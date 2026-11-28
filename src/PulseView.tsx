import { Activity, ArrowUpRight, CalendarClock, GitBranch, LockKeyhole } from 'lucide-react'
import { dueLabel, pulse, statusName } from './domain'
import type { Board, Task } from './domain'
import type { WorkspaceActivity } from './data'
import { historyWindow, momentum } from './momentum'
import { EmptyArt } from './WorkspaceUI'

export type History = { events: WorkspaceActivity[]; loading: boolean; error: string }

export function PulseView({ data, board, history, open, retry }: {
  data: ReturnType<typeof pulse>; board: Board; history: History; open: (task: Task) => void; retry: () => void
}) {
  const trend = momentum(history.events, historyWindow().dates)
  const shortDate = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return <div className="pulse-view">
    <section className="pulse-hero">
      <div><div className="pulse-kicker"><Activity size={16} /> Project health</div><h2>What to work on next</h2>
        <p>See what’s ready, what’s at risk, and which tasks unlock the most work.</p></div>
      <div className="pulse-signal"><strong>{data.percent}%</strong><span>Board complete</span><progress max={100} value={data.percent} aria-label="Board completion" /></div>
    </section>
    <div className="pulse-grid">
      <section className="panel pulse-next">
        <div className="pulse-heading"><div><h2>Recommended next actions</h2><p>Ranked by priority, deadlines, and dependencies.</p></div><ArrowUpRight size={20} /></div>
        {data.recommendations.length ? <div className="recommendations">
          {data.recommendations.map(entry => <article className="pulse-recommendation" key={entry.task.id}>
            <div className="panel-title"><button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><span className="badge score">{entry.score} points</span></div>
            <p>{entry.immediate} directly unblocked · {entry.downstream} unfinished downstream</p>
            <details><summary>Score breakdown</summary><dl>{Object.entries(entry.points).map(([reason, points]) => <div key={reason}><dt>{reason}</dt><dd>+{points}</dd></div>)}</dl></details>
          </article>)}
        </div> : <div className="pulse-empty"><EmptyArt compact /><p>{!data.total ? 'Add your first task to see recommendations.' : data.total === data.completed ? 'All tasks are complete.' : 'Every open task is blocked. Review prerequisites below.'}</p></div>}
      </section>
      <section className="panel momentum-panel" aria-label="Momentum">
        <div className="pulse-heading"><div><h2>Momentum</h2><p>Task status changes over the last 14 days.</p></div><Activity size={20} /></div>
        {history.loading ? <div className="history-skeleton" role="status">Loading activity…</div> :
          history.error ? <div className="history-empty"><p>{history.error}</p><button className="text-button" onClick={retry}>Retry activity</button></div> :
            !trend.maximum ? <div className="pulse-empty"><EmptyArt compact /><p>No completions or reopenings recorded in this period. Move a task to or from Done to start tracking momentum.</p></div> :
              <figure className="momentum-chart">
                <figcaption><span><i />{trend.completed} completed</span><span><i />{trend.reopened} reopened</span></figcaption>
                <div className="momentum-bars" role="list" aria-label="Daily task transitions">
                  {trend.points.map(point => <div role="listitem" key={point.date} aria-label={`${shortDate(point.date)}: ${point.completed} completed, ${point.reopened} reopened`}
                    title={`${shortDate(point.date)} · ${point.completed} completed · ${point.reopened} reopened`}><i style={{ height: `${point.completed / trend.maximum * 100}%` }} /><i style={{ height: `${point.reopened / trend.maximum * 100}%` }} /></div>)}
                </div><div className="chart-dates"><span>{shortDate(trend.points[0].date)}</span><span>Today</span></div>
              </figure>}
      </section>
    </div>
    <div className="pulse-lists">
      <section className="panel"><div className="pulse-heading"><div><h2>Blocked dependencies</h2><p>{data.blocked.size} blocked · {data.bottlenecks.length} bottlenecks</p></div><GitBranch size={19} /></div>
        {data.blocked.size ? [...data.blocked].map(([id, prerequisites]) => {
          const task = board.tasks.find(item => item.id === id)
          if (!task) return null
          return <div className="pulse-row dependency-row" key={id}><LockKeyhole size={14} /><div><button className="text-button" onClick={() => open(task)}>{task.title}</button>
            <small>Waiting on {board.tasks.filter(item => prerequisites.has(item.id)).map(item => item.title).join(', ')}</small></div></div>
        }) : <p>No tasks are blocked.</p>}
        {!!data.bottlenecks.length && <div className="bottleneck-list"><h3>Tasks that unlock work</h3>{data.bottlenecks.map(entry => <div className="pulse-row" key={entry.task.id}>
          <button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><small>{entry.immediate} directly unblocked · {entry.downstream} downstream</small></div>)}</div>}
      </section>
      <section className="panel"><div className="pulse-heading"><div><h2>Deadline risks</h2><p>{data.soon} due within three days · {data.high} high-priority open</p></div><CalendarClock size={19} /></div>
        {data.attention.length ? data.attention.map(entry => <div className="pulse-row" key={entry.task.id}>
          <button className="text-button" onClick={() => open(entry.task)}>{entry.task.title}</button><small>{dueLabel(entry.task)} · {statusName[entry.task.status]}</small>
        </div>) : <p>No deadlines need attention.</p>}
      </section>
    </div>
  </div>
}
