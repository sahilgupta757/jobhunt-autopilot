import { memo } from 'react'
import type { Card } from '../data/types.ts'
import { FitBar, SegTag, StateLabel, Tile } from './Chip.tsx'
import { dropPin } from '../data/drops.ts'
import { laneOf, longDate } from './format.ts'
import { reasonOf, rejectedAfter } from './rows.ts'

interface Props {
  columns: { key: string; cards: Card[] }[]
  rejectedNote: string         // the line over the Rejected column
  selectedId: string | null
  openId: string | null
  onOpen: (c: Card) => void
}

// A column with no cards is left out.
// A card holds the company tile, the title, the company and lane, and the score. A held card adds its one reason, and a rejected card how long the answer took.
export function BoardView({ columns, rejectedNote, selectedId, openId, onOpen }: Props) {
  return (
    <section className="board">
      {columns.filter((col) => col.cards.length > 0).map((col) => (
        <div className="column" key={col.key}>
          <h2 className="col-head">
            <StateLabel value={col.key} />
            <span className="num fr-count">{col.cards.length}</span>
          </h2>
          {col.key === 'rejected' && <p className="col-note">{rejectedNote}</p>}
          <div className="col-body">
            {col.cards.map((c) => <RoleCard key={c.id} c={c} selected={selectedId === c.id} open={openId === c.id} onOpen={onOpen} />)}
          </div>
        </div>
      ))}
    </section>
  )
}

// Memoised, so opening or moving the selection redraws the two cards that changed and not every card on the board.
const RoleCard = memo(function RoleCard({ c, selected, open, onOpen }: { c: Card; selected: boolean; open: boolean; onOpen: (c: Card) => void }) {
  const reason = reasonOf(c)
  const after = rejectedAfter(c)
  const lane = laneOf(c.source, c.channel)
  return (
    <button
      data-id={c.id}
      className={`card${selected ? ' selected' : ''}${open ? ' open' : ''}`}
      onClick={() => onOpen(c)}
    >
      <span className="who">
        <Tile name={c.company || '?'} />
        <span className="who-text">
          <span className="who-name">{c.role || 'Untitled role'}</span>
          <span className="who-sub"><span>{c.company || 'Unknown company'}</span></span>
        </span>
      </span>
      <span className="card-foot">
        <SegTag tone={lane.tone}>{lane.text}</SegTag>
        <FitBar value={c.match} />
      </span>
      {c.column === 'dropped' && (
        <span className="tag card-pin" title={c.dropReason ? `${c.dropReason.type}${c.dropReason.text ? `: ${c.dropReason.text}` : ''}` : 'No reason is recorded on this row.'}>
          {c.dropReason ? dropPin(c.dropReason) : 'No reason'}
        </span>
      )}
      {after && <span className="tag card-pin" title={`Rejected ${longDate(c.responseDate)}`}>{after}</span>}
      {reason && <span className="card-reason">{reason}</span>}
    </button>
  )
})
