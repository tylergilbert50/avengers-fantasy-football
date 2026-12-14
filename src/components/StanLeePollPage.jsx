import { useCallback, useState } from 'react'
import { useAwardPoll } from '../hooks/useEspn.js'
import { submitAwardVote } from '../lib/api.js'
import './comic.css'
import './PollPage.css'
import './StanLeePollPage.css'

/**
 * The Stan Lee Award poll: pick one manager, once a season, in secret.
 *
 * There is no results table and never will be on this page — the server
 * doesn't send one. A manager sees the ballot, then their own pick back, and
 * how many ballots are in. Who's winning stays sealed until the award is
 * presented.
 */
function AwardBallot({ managers, onSubmit, isSending, error }) {
  const [choice, setChoice] = useState(null)

  return (
    <div className="pp-ballot">
      <div className="pp-ballot-head">
        <p className="pp-progress" role="status">
          {choice ? 'Pick made. Lock it in.' : 'Pick one manager'}
        </p>
      </div>

      <ul className="pp-choices" role="radiogroup" aria-label="Stan Lee Award nominee">
        {managers.map((manager) => {
          const picked = choice === manager.id
          return (
            <li key={manager.id}>
              <button
                type="button"
                role="radio"
                aria-checked={picked}
                className={`pp-choice${picked ? ' is-ranked' : ''}`}
                onClick={() => setChoice(picked ? null : manager.id)}
              >
                <span className={`pp-slot${picked ? ' is-filled' : ''}`} aria-hidden="true">
                  {picked ? '★' : ''}
                </span>
                <span className="pp-choice-text">
                  <span className="pp-name">{manager.name}</span>
                  <span className="pp-team">{manager.teamName}</span>
                </span>
              </button>
            </li>
          )
        })}
      </ul>

      {error && (
        <p className="pp-error" role="alert">
          {error}
        </p>
      )}

      <div className="pp-actions">
        <button
          type="button"
          className="pp-clear"
          onClick={() => setChoice(null)}
          disabled={!choice || isSending}
        >
          Clear
        </button>
        <button
          type="button"
          className="pp-submit"
          onClick={() => onSubmit(choice)}
          disabled={!choice || isSending}
        >
          {isSending ? 'Sending…' : 'Vote'}
        </button>
      </div>
    </div>
  )
}

function voteCountLabel(count) {
  return `${count} ${count === 1 ? 'vote' : 'votes'} cast`
}

export default function StanLeePollPage() {
  const { data: poll, error, refresh, replace } = useAwardPoll()
  const [sending, setSending] = useState(false)
  const [voteError, setVoteError] = useState(null)

  const cast = useCallback(
    async (choice) => {
      setSending(true)
      setVoteError(null)
      try {
        replace(await submitAwardVote({ choice }))
      } catch (failure) {
        setVoteError(failure.message)
      } finally {
        setSending(false)
      }
    },
    [replace],
  )

  return (
    <div className="page-shell is-poll is-stan-lee">
      <div className="page-inner">
        <header className="page-head">
          <div className="title-block">
            <h1 className="title">
              <span className="title-small">{poll?.season ?? 'The'}</span> Stan Lee Award Poll
            </h1>
          </div>
        </header>

        {error && (
          <div className="state state-error" role="alert">
            <p className="state-title">Couldn’t load the poll.</p>
            <p className="state-detail">{error.message}</p>
            <button type="button" className="retry" onClick={refresh}>
              Try again
            </button>
          </div>
        )}

        {poll?.isOpen && !poll.hasVoted && (
          <AwardBallot
            managers={poll.managers}
            onSubmit={cast}
            isSending={sending}
            error={voteError}
          />
        )}

        {poll && <p className="page-foot">{voteCountLabel(poll.voteCount)}</p>}

        {/* Temporary: a way in to the announcement screen while it's being
            built. Only in `npm run dev`, so it never ships to the league. */}
        {import.meta.env.DEV && (
          <p className="sl-preview">
            <a className="pp-clear" href="#/stan-lee-reveal">
              Preview the announcement
            </a>
          </p>
        )}
      </div>
    </div>
  )
}
