import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MeetingPanel } from '../src/components/meeting-panel';
import { MeetingPeople } from '../src/components/meeting-people';
import { MeetingChat } from '../src/components/meeting-chat';
import { MeetingCaptions } from '../src/components/meeting-captions';
const admitted = Array.from({ length: 80 }, (_, index) => ({
  identity: 'g_' + index,
  name:
    index === 0
      ? 'Alex Chen'
      : index === 1
        ? 'Kim Park'
        : index === 2
          ? 'Participant'.repeat(14)
          : 'Guest ' + index,
  role: index === 0 ? 'HOST' : 'GUEST',
}));
const names = Object.fromEntries(admitted.map((item) => [item.identity, item.name]));
const connected = Object.fromEntries(
  admitted.map((item) => [
    item.identity,
    { ...item, local: item.identity === 'g_0', speaking: item.identity === 'g_1' },
  ]),
);
const hands = [{ identity: 'g_1', order: '1' }];
function Fixture() {
  const [current, select] = useState('chat'),
    [captionTarget, target] = useState(null);
  const close = useRef(null);
  return (
    <main className="room-shell room-shell-connected" data-theme="dark">
      <header className="room-header">
        <h1>Design review</h1>
      </header>
      <div className="room-feedback" />
      <div className="room-live">
        <div className="room-stage">
          <button onClick={() => select('participants')}>Participants</button>
          <button onClick={() => select('chat')}>Chat</button>
          <button onClick={() => select('transcript')}>Transcript</button>
          <div className="live-captions" ref={target} />
        </div>
        <MeetingPanel
          current={current}
          close={() => select(null)}
          closeRef={close}
          count={admitted.length}
        >
          <div className="room-engagement">
            <MeetingChat
              base="/meeting"
              local="g_0"
              names={names}
              connected
              open={current === 'chat'}
              onUnread={() => {}}
              post={async (path, body) => {
                const res = await fetch('/meeting/' + path, {
                  method: 'POST',
                  body: JSON.stringify(body),
                });
                if (!res.ok) throw new Error('Delivery failed');
                return res;
              }}
            />
            <div className="people-viewport" hidden={current !== 'participants'}>
              <MeetingPeople
                admitted={admitted}
                connected={connected}
                local="g_0"
                ai={null}
                hands={hands}
                tracks={[]}
                microphone={false}
                camera={false}
                host={false}
                ready
                busy={false}
                pinned={null}
                retries={[]}
                waiting={0}
              />
            </div>
            <div className="room-tool-dock" hidden={current !== 'transcript'}>
              <MeetingCaptions
                meetingId="meeting"
                sessionId="session"
                names={names}
                ended={false}
                startedAt="2026-12-14T10:00:00Z"
                captionTarget={captionTarget}
                docked
              />
            </div>
          </div>
        </MeetingPanel>
      </div>
    </main>
  );
}
createRoot(document.querySelector('#root')).render(<Fixture />);
