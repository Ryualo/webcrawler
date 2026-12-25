import { useSettings } from '../../settings/settings';
import { keyName } from '../../hooks/useKeys';
import { useUi } from '../../stores/ui';
import { Dialog } from '../kit';
import { CandlePip, NervePip, SealPip } from '../icons';

const H = ({ children }: { children: React.ReactNode }) => <h3 className="mt-6 mb-1.5 font-title text-xl first:mt-0">{children}</h3>;

export function HowTo() {
  const open = useUi((s) => s.open);
  const key = keyName(useSettings((s) => s.pttKey));
  return (
    <Dialog title="How to play" wide onClose={() => open(null)}>
      <div className="max-w-prose">
        <H>The table</H>
        <p>Two people sit at a table with the Vessel between them. It holds a ring of sealed omens. You are both told how many are marked. Nobody is told which.</p>
        <p className="mt-2 flex items-center gap-1.5"><CandlePip lit /><CandlePip lit /><CandlePip lit /><CandlePip lit /><span className="ml-2">You each start with four candles. When your last one goes out, you lose.</span></p>

        <H>Your turn</H>
        <dl className="grid gap-3">
          <div>
            <dt className="label text-lg">FACE IT</dt>
            <dd>Open the next seal on yourself. If it is hollow <SealPipInline omen="hollow" />, you gain one nerve. If it is marked <SealPipInline omen="marked" />, you lose a candle.</dd>
          </div>
          <div>
            <dt className="label text-lg">TURN IT</dt>
            <dd>Open the next seal on your opponent. If it is marked, it takes one candle, plus one for every nerve you hold. If it is hollow, your nerve is spent for nothing. Nobody’s last candle goes out together with others: it has to be taken alone.</dd>
          </div>
          <div>
            <dt className="label text-lg">LISTEN</dt>
            <dd>Once a round, learn the seal <em>after</em> the next one: the one your opponent will have to decide about. Then tell them what you heard. It does not have to be true.</dd>
          </div>
        </dl>
        <p className="mt-3 flex items-center gap-2"><NervePip held /><NervePip held /> You can hold two nerve at most.</p>
        <p className="mt-2">The turn passes after every seal. You have 45 seconds to decide; if you do not, you face it. When no marked seals are left, the Vessel is filled again with worse odds.</p>

        <H>Talking</H>
        <p>Hold {key} to speak, or hold the talk button on a phone. Nothing is sent when you let go, and nothing is ever recorded. You can switch to an open microphone in Settings. There is also a text chat, and a set of gestures your character performs at the table.</p>

        <H>Looking and choosing</H>
        <p>On a computer, click the room to look with the mouse and press Escape to get the pointer back, or just drag. On a phone, drag anywhere. Choose with the buttons, or with 1, 2 and 3, then Enter to confirm.</p>

        <H>If someone drops out</H>
        <p>The game pauses and waits. Reopen the same page to take your seat back. If they are gone for a minute, the player who stayed can end the match.</p>
        <p className="mt-6 text-sm text-ash">Every result is drawn on the server with secure randomness. Your browser never knows what is in the Vessel.</p>
      </div>
    </Dialog>
  );
}
const SealPipInline = ({ omen }: { omen: 'hollow' | 'marked' }) => <span className="mx-0.5 inline-block align-[-3px]"><SealPip omen={omen} /></span>;
