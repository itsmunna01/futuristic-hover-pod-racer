import type { ScoreEntry } from '../game/storage';
import { formatInt } from '../game/util';

interface Props {
  scores: ScoreEntry[];
  highlight?: number;
  max?: number;
}

export function ScoreTable({ scores, highlight = -1, max }: Props) {
  const rows = max ? scores.slice(0, max) : scores;
  if (rows.length === 0) {
    return <div className="scores-empty">No runs yet — set the first record.</div>;
  }
  return (
    <table className="scores">
      <tbody>
        {rows.map((s, i) => (
          <tr key={`${s.date}-${i}`} className={i === highlight ? 'me' : undefined}>
            <td className="rank">{i + 1}</td>
            <td>{s.name}</td>
            <td className="num">{formatInt(s.score)}</td>
            <td className="num dim">{(s.dist / 1000).toFixed(1)} km</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
