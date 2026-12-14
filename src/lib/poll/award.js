/**
 * The Stan Lee Award poll: one vote each, one manager, once a season.
 *
 * It is a secret ballot. Unlike the managers' poll there is no results table:
 * nothing this file returns says who anyone voted for, or how many votes any
 * manager has. The only things that come back are how many ballots have been
 * cast and, to the browser that cast it, its own pick. Whoever counts them reads
 * the database directly (see docs/poll.md).
 *
 * The ballots live in the managers' poll's own table, `poll_votes`, filed under
 * week 0. The weekly poll only ever reads week 1 and up, so the two never meet,
 * and the table's unique (season, week, voter_id) index is exactly the
 * one-vote-a-season rule this needs — no second table to create.
 */

import { normalizeLeague } from '../espn/normalize.js'
import { HISTORY_VIEWS, loadLeague } from '../espn/season.js'
import { ballotManagers } from './ballot.js'
import { assertPollConfigured, readPollEnv, VOTER_COOKIE, VOTER_COOKIE_MAX_AGE } from './config.js'
import { DuplicateVoteError, fetchVotes, hashIp, insertVote, newVoterId } from './store.js'

/** The drawer in `poll_votes` the award's ballots are filed in. */
export const AWARD_WEEK = 0

const NO_CACHE = 0

function readCookie(headers = {}, name) {
  const jar = headers.cookie ?? headers.Cookie ?? ''
  for (const part of String(jar).split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return decodeURIComponent(rest.join('='))
  }
  return null
}

function voterCookie(voterId) {
  return [
    `${VOTER_COOKIE}=${voterId}`,
    'Path=/',
    `Max-Age=${VOTER_COOKIE_MAX_AGE}`,
    'HttpOnly',
    'SameSite=Lax',
    'Secure',
  ].join('; ')
}

function badRequest(message, status = 400) {
  const error = new Error(message)
  error.status = status
  return error
}

/**
 * Is this a vote for one manager who is actually in the league?
 *
 * @returns {{ ok: boolean, error?: string }}
 */
export function validateAwardChoice(choice, managers) {
  if (typeof choice !== 'string' || choice === '') {
    return { ok: false, error: 'Pick a manager before voting.' }
  }
  if (!managers.some((manager) => manager.id === choice)) {
    return { ok: false, error: 'That manager is not in the league.' }
  }
  return { ok: true }
}

/**
 * Open unless `STAN_LEE_POLL_CLOSED` is set — the award is handed out when the
 * league decides, not on a calendar, so closing it is a switch rather than a
 * date.
 */
export function awardPollOpen(env = {}) {
  const flag = String(env.STAN_LEE_POLL_CLOSED ?? '').trim().toLowerCase()
  return !(flag === '1' || flag === 'true' || flag === 'yes')
}

async function awardState({ env, params }) {
  const config = assertPollConfigured(readPollEnv(env))
  const { raw, season } = await loadLeague({ env, params, views: HISTORY_VIEWS })
  const league = normalizeLeague(raw)
  return {
    config,
    season,
    isOpen: awardPollOpen(env),
    managers: ballotManagers(league).map(({ id, name, teamName }) => ({ id, name, teamName })),
  }
}

/**
 * What the page is given. Deliberately nothing about anybody else's ballot:
 * the count, and this browser's own pick if it has made one.
 */
function payload({ state, votes, yourChoice }) {
  return {
    season: state.season,
    isOpen: state.isOpen,
    managers: state.managers,
    hasVoted: yourChoice != null,
    yourChoice,
    voteCount: votes.length,
    fetchedAt: new Date().toISOString(),
  }
}

/** GET /api/stan-lee — the ballot, or your receipt. Never the result. */
export async function handleAwardPoll({ env, params, headers = {}, votesFor = fetchVotes }) {
  const state = await awardState({ env, params })
  const votes = await votesFor({ config: state.config, season: state.season, week: AWARD_WEEK })

  const voterId = readCookie(headers, VOTER_COOKIE)
  const mine = voterId ? votes.find((vote) => vote.voterId === voterId) : null

  return {
    status: 200,
    body: payload({ state, votes, yourChoice: mine?.ballot?.[0] ?? null }),
    cacheSeconds: NO_CACHE,
  }
}

/** POST /api/stan-lee/vote — `{ choice: managerId }`, once a season. */
export async function handleAwardVote({ env, params, method, body, headers = {}, ip }) {
  if (method !== 'POST') throw badRequest('Send a vote with POST.', 405)

  const state = await awardState({ env, params })
  if (!state.isOpen) throw badRequest('Voting for the Stan Lee Award has closed.', 409)

  const check = validateAwardChoice(body?.choice, state.managers)
  if (!check.ok) throw badRequest(check.error)

  const { config, season } = state
  const existing = await fetchVotes({ config, season, week: AWARD_WEEK })

  const voterId = readCookie(headers, VOTER_COOKIE) ?? newVoterId()
  const ipHash = hashIp(ip, config.ipSalt)
  const already = 'You have already voted for this season’s Stan Lee Award.'

  if (existing.some((vote) => vote.voterId === voterId)) {
    throw new DuplicateVoteError(already)
  }
  if (config.maxVotesPerIp > 0 && ipHash) {
    const fromHere = existing.filter((vote) => vote.ipHash === ipHash).length
    if (fromHere >= config.maxVotesPerIp) {
      throw new DuplicateVoteError('A Stan Lee Award vote has already come from this network.')
    }
  }

  try {
    await insertVote({ config, season, week: AWARD_WEEK, voterId, ipHash, ballot: [body.choice] })
  } catch (error) {
    if (error instanceof DuplicateVoteError) throw new DuplicateVoteError(already)
    throw error
  }

  return {
    status: 200,
    body: payload({
      state,
      votes: [...existing, { voterId }],
      yourChoice: body.choice,
    }),
    cacheSeconds: NO_CACHE,
    headers: { 'set-cookie': voterCookie(voterId) },
  }
}
