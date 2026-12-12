'use client';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import * as Y from 'yjs';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import {
  canvasColors,
  canvasKinds,
  canvasLimits,
  validateCanvasState,
  type CanvasKind,
  type CanvasShape,
} from '@vaartiva/contracts/canvas';
import { businessRequest, accountRequest, type Profile } from '../lib/account-api';
import type { MeetingNotesAccess } from '../lib/meeting-api';

type Shape = CanvasShape & { id: string };
type Presence = { id: string; name: string; color: string; x?: number; y?: number };
type Operation = {
  type: 'create' | 'move' | 'pan';
  start: [number, number];
  shape?: Shape;
  pan?: [number, number];
  client?: [number, number];
  result?: Shape;
};
export function ShapeDrawing({ shape }: { shape: CanvasShape }) {
  const common = {
    stroke: shape.color,
    strokeWidth: shape.stroke,
    fill: 'none',
    vectorEffect: 'non-scaling-stroke' as const,
  };
  if (shape.kind === 'rectangle')
    return (
      <rect
        {...common}
        x={Math.min(shape.x, shape.x + shape.width)}
        y={Math.min(shape.y, shape.y + shape.height)}
        width={Math.abs(shape.width)}
        height={Math.abs(shape.height)}
      />
    );
  if (shape.kind === 'ellipse')
    return (
      <ellipse
        {...common}
        cx={shape.x + shape.width / 2}
        cy={shape.y + shape.height / 2}
        rx={Math.abs(shape.width) / 2}
        ry={Math.abs(shape.height) / 2}
      />
    );
  if (shape.kind === 'line')
    return (
      <line
        {...common}
        x1={shape.x}
        y1={shape.y}
        x2={shape.x + shape.width}
        y2={shape.y + shape.height}
      />
    );
  if (shape.kind === 'pen')
    return (
      <polyline
        {...common}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={(shape.points ?? []).map(([x, y]) => `${shape.x + x},${shape.y + y}`).join(' ')}
      />
    );
  return (
    <text x={shape.x} y={shape.y} fill={shape.color} fontSize={24}>
      {shape.text}
    </text>
  );
}
export function WhiteboardEditor({
  meetingId,
  occurrenceId,
  guestId,
  guestName,
}: {
  meetingId: string;
  occurrenceId?: string;
  guestId?: string;
  guestName?: string;
}) {
  const [objects, setObjects] = useState<Shape[]>([]),
    [presence, setPresence] = useState<Presence[]>([]),
    [access, setAccess] = useState<MeetingNotesAccess | null>(null),
    [connected, setConnected] = useState(false),
    [status, setStatus] = useState('Connecting…'),
    [error, setError] = useState(''),
    [binding, setBinding] = useState(0);
  const [tool, setTool] = useState<CanvasKind | 'select' | 'pan'>('select'),
    [color, setColor] = useState(canvasColors[0]!),
    [stroke, setStroke] = useState(3),
    [text, setText] = useState('Text'),
    [selected, setSelected] = useState<string | null>(null),
    [preview, setPreview] = useState<Shape | null>(null),
    [view, setView] = useState({ x: 0, y: 0, zoom: 1 });
  const documentRef = useRef<Y.Doc | null>(null),
    providerRef = useRef<HocuspocusProvider | null>(null),
    operation = useRef<Operation | null>(null),
    lastCursor = useRef(0);
  const endpoint = process.env.NEXT_PUBLIC_COLLABORATION_URL;
  const path = guestId
    ? '/api/business/guest/whiteboard'
    : `/api/business/meetings/${encodeURIComponent(meetingId)}/whiteboard${occurrenceId ? `?occurrenceId=${encodeURIComponent(occurrenceId)}` : ''}`;
  useEffect(() => {
    if (!endpoint) return;
    let active = true,
      provider: HocuspocusProvider | undefined,
      socket: HocuspocusProviderWebsocket | undefined,
      doc: Y.Doc | undefined,
      renewing = false;
    const controller = new AbortController();
    let initial: MeetingNotesAccess | undefined;
    const read = () => businessRequest<MeetingNotesAccess>(path, { signal: controller.signal });
    async function start() {
      try {
        const [grant, profile] = await Promise.all([
          read(),
          guestId
            ? Promise.resolve({ id: guestId, displayName: guestName ?? 'Guest' })
            : accountRequest<Profile>(''),
        ]);
        if (!active) return;
        if (grant.documentType !== 'WHITEBOARD')
          throw new Error('Unexpected collaborative document type.');
        initial = grant;
        setAccess(grant);
        setObjects([]);
        setSelected(null);
        setPreview(null);
        setError('');
        doc = new Y.Doc();
        documentRef.current = doc;
        const canvas = doc.getMap<Y.Map<unknown>>('canvas'),
          deleted = doc.getMap<boolean>('deleted');
        const observe = () => {
          if (!active || !doc) return;
          const problem = validateCanvasState(canvas.toJSON(), deleted.toJSON());
          if (problem) {
            setError(problem);
            setConnected(false);
            return;
          }
          setObjects(
            [...canvas.entries()]
              .filter(([id]) => !deleted.has(id))
              .map(([id, shape]) => ({ id, ...(shape.toJSON() as CanvasShape) }))
              .sort((a, b) => a.id.localeCompare(b.id)),
          );
        };
        canvas.observeDeep(observe);
        deleted.observe(observe);
        socket = new HocuspocusProviderWebsocket({
          url: endpoint!,
          maxAttempts: 5,
          minDelay: 500,
          maxDelay: 10000,
          factor: 2,
          jitter: true,
          onMaxAttemptsFailed: () => {
            if (active) {
              setConnected(false);
              setError('Whiteboard connection lost. Retry whiteboard access.');
            }
          },
        });
        provider = new HocuspocusProvider({
          websocketProvider: socket,
          name: `${grant.documentId}:${grant.generation}`,
          document: doc,
          token: async () => {
            const fresh = await read();
            if (!active) throw new Error('Whiteboard closed.');
            if (fresh.generation !== grant.generation || fresh.readOnly !== grant.readOnly) {
              socket?.disconnect();
              setConnected(false);
              setBinding((value) => value + 1);
              throw new Error('Whiteboard access changed.');
            }
            setAccess(fresh);
            return fresh.grant;
          },
          onStatus: ({ status }) => {
            if (active) {
              if (status !== 'connected') setConnected(false);
              setStatus(
                status === 'connected' ? 'Synchronizing canvas…' : 'Reconnecting to canvas…',
              );
            }
          },
          onSynced: ({ state }) => {
            if (active && state) {
              observe();
              setConnected(true);
              setError('');
              setStatus('Synchronized; waiting for durable save confirmation.');
            }
          },
          onAuthenticationFailed: () => {
            socket?.disconnect();
            if (active) {
              setConnected(false);
              setError('Whiteboard authorization must be renewed.');
            }
          },
          onStateless: ({ payload }) => {
            if (!active) return;
            try {
              const message = JSON.parse(payload) as { type?: string };
              if (message.type === 'persistence-saved') setStatus('Saved to server');
              if (message.type === 'persistence-pending')
                setStatus('Recent drawing is waiting for a durable save.');
              if (message.type === 'persistence-error')
                setError('Canvas persistence failed. Retry whiteboard access.');
              if (message.type === 'generation-retired') setBinding((value) => value + 1);
            } catch {
              setError('Canvas status could not be verified.');
            }
          },
        });
        providerRef.current = provider;
        provider.attach();
        provider.awareness?.setLocalStateField('user', {
          id: profile.id,
          name: profile.displayName,
          color: canvasColors[1],
        });
        const awareness = () => {
          if (!active) return;
          const users: Presence[] = [];
          for (const [clientId, state] of provider?.awareness?.getStates() ?? []) {
            if (clientId === doc?.clientID) continue;
            const user = state.user as { id?: string; name?: string; color?: string } | undefined,
              drawing = state.drawing as { x?: number; y?: number } | undefined;
            if (user?.id && user.name)
              users.push({
                id: `${user.id}:${clientId}`,
                name: user.name,
                color: user.color ?? canvasColors[1]!,
                ...(Number.isFinite(drawing?.x) && Number.isFinite(drawing?.y)
                  ? { x: drawing!.x, y: drawing!.y }
                  : {}),
              });
          }
          setPresence(users);
        };
        provider.awareness?.on('change', awareness);
        observe();
      } catch (cause) {
        if (active) {
          setConnected(false);
          setError(cause instanceof Error ? cause.message : 'Whiteboard unavailable.');
        }
      }
    }
    async function renew() {
      if (!active || renewing || !initial) return;
      renewing = true;
      try {
        const fresh = await read();
        if (
          active &&
          (fresh.generation !== initial.generation || fresh.readOnly !== initial.readOnly)
        ) {
          setConnected(false);
          setBinding((value) => value + 1);
        }
      } catch (cause) {
        if (active) {
          socket?.disconnect();
          setAccess(null);
          setObjects([]);
          setConnected(false);
          setError(cause instanceof Error ? cause.message : 'Whiteboard access unavailable.');
        }
      } finally {
        renewing = false;
      }
    }
    const visible = () => {
      if (document.visibilityState === 'visible') void renew();
    };
    const reconcile = () => void renew();
    window.addEventListener('online', reconcile);
    window.addEventListener('vaartiva:meeting-reconcile', reconcile);
    document.addEventListener('visibilitychange', visible);
    const timer = setInterval(reconcile, 30000);
    void start();
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('online', reconcile);
      window.removeEventListener('vaartiva:meeting-reconcile', reconcile);
      document.removeEventListener('visibilitychange', visible);
      operation.current = null;
      provider?.awareness?.setLocalState(null);
      provider?.destroy();
      socket?.destroy();
      doc?.destroy();
      documentRef.current = null;
      providerRef.current = null;
    };
  }, [path, endpoint, guestId, guestName, binding]);
  const writable = connected && Boolean(access) && !access?.readOnly && !error;
  function commit(shape: Shape, move = false) {
    const doc = documentRef.current;
    if (!doc || !writable) return;
    const canvas = doc.getMap<Y.Map<unknown>>('canvas'),
      deleted = doc.getMap<boolean>('deleted');
    if (deleted.has(shape.id)) return;
    const { id, ...fields } = shape;
    const next = { ...canvas.toJSON(), [id]: fields };
    const problem = validateCanvasState(next, deleted.toJSON());
    if (problem) {
      setError(problem);
      return;
    }
    doc.transact(() => {
      if (move) {
        const current = canvas.get(id);
        if (current) {
          current.set('x', shape.x);
          current.set('y', shape.y);
        }
      } else {
        const object = new Y.Map<unknown>();
        for (const [key, value] of Object.entries(fields)) object.set(key, value);
        canvas.set(id, object);
      }
    });
    setStatus('Recent drawing is waiting for a durable save.');
  }
  function remove() {
    const doc = documentRef.current;
    if (!doc || !writable || !selected) return;
    const deleted = doc.getMap<boolean>('deleted');
    if (deleted.size >= canvasLimits.tombstones) {
      setError('Canvas deletion limit reached.');
      return;
    }
    doc.transact(() => {
      deleted.set(selected, true);
      doc.getMap('canvas').delete(selected);
    });
    setSelected(null);
  }
  function nudge(x: number, y: number) {
    const shape = objects.find((object) => object.id === selected);
    if (shape) commit({ ...shape, x: shape.x + x, y: shape.y + y }, true);
  }
  function point(event: PointerEvent<SVGSVGElement>): [number, number] {
    const rect = event.currentTarget.getBoundingClientRect();
    return [
      view.x + ((event.clientX - rect.left) * 1000) / rect.width / view.zoom,
      view.y + ((event.clientY - rect.top) * 600) / rect.height / view.zoom,
    ];
  }
  function down(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    const start = point(event);
    const target =
      event.target instanceof Element
        ? event.target.closest('[data-object]')?.getAttribute('data-object')
        : null;
    if (tool === 'pan') {
      operation.current = {
        type: 'pan',
        start,
        pan: [view.x, view.y],
        client: [event.clientX, event.clientY],
      };
    } else if (tool === 'select') {
      setSelected(target ?? null);
      if (writable && target) {
        const shape = objects.find((object) => object.id === target);
        if (shape) operation.current = { type: 'move', start, shape };
      }
    } else if (writable) {
      const shape: Shape = {
        id: crypto.randomUUID(),
        kind: tool,
        x: start[0],
        y: start[1],
        width: 0,
        height: 0,
        color,
        stroke,
        ...(tool === 'pen'
          ? {
              points: [
                [0, 0],
                [0, 0],
              ] as [number, number][],
            }
          : {}),
        ...(tool === 'text' ? { text } : {}),
      };
      if (tool === 'text') {
        commit(shape);
        setSelected(shape.id);
        return;
      }
      operation.current = { type: 'create', start, shape };
      setPreview(shape);
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<SVGSVGElement>) {
    const current = point(event);
    if (providerRef.current && Date.now() - lastCursor.current > 50) {
      lastCursor.current = Date.now();
      providerRef.current.awareness?.setLocalStateField('drawing', {
        x: current[0],
        y: current[1],
      });
    }
    const op = operation.current;
    if (!op) return;
    if (op.type === 'pan' && op.pan && op.client) {
      const rect = event.currentTarget.getBoundingClientRect();
      setView((old) => ({
        ...old,
        x: op.pan![0] - ((event.clientX - op.client![0]) * 1000) / rect.width / old.zoom,
        y: op.pan![1] - ((event.clientY - op.client![1]) * 600) / rect.height / old.zoom,
      }));
      return;
    }
    if (!op.shape) return;
    const dx = current[0] - op.start[0],
      dy = current[1] - op.start[1];
    const next =
      op.type === 'move'
        ? { ...op.shape, x: op.shape.x + dx, y: op.shape.y + dy }
        : op.shape.kind === 'pen'
          ? {
              ...op.shape,
              points: [
                ...(op.shape.points ?? []).slice(0, canvasLimits.points - 1),
                [dx, dy] as [number, number],
              ],
            }
          : { ...op.shape, width: dx, height: dy };
    if (op.type === 'create' && op.shape.kind === 'pen') op.shape = next;
    op.result = next;
    setPreview(next);
  }
  function up(event: PointerEvent<SVGSVGElement>) {
    const op = operation.current;
    operation.current = null;
    const result = op?.result ?? op?.shape;
    if (op && result && op.type !== 'pan') {
      commit(result, op.type === 'move');
      setSelected(result.id);
    }
    setPreview(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }
  return (
    <div className="mt-4 min-w-0">
      <p role="status">{status}</p>
      {!endpoint && <p role="alert">Whiteboard collaboration is not configured.</p>}
      {access?.readOnly && <p className="text-sm mt-2">Read-only whiteboard.</p>}
      {error && (
        <p role="alert" className="form-error mt-2">
          {error}
        </p>
      )}
      <button
        type="button"
        className="text-button mt-2"
        onClick={() => {
          setError('');
          setConnected(false);
          setAccess(null);
          setObjects([]);
          setBinding((value) => value + 1);
        }}
      >
        Retry whiteboard access
      </button>
      <div
        className="artifact-filter flex flex-wrap gap-3 mt-3"
        role="group"
        aria-label="Drawing tools"
      >
        <label>
          Tool
          <select
            aria-label="Drawing tool"
            value={tool}
            onChange={(event) => setTool(event.target.value as typeof tool)}
          >
            <option value="select">Select / move</option>
            <option value="pan">Pan</option>
            {canvasKinds.map((kind) => (
              <option key={kind} value={kind}>
                {kind}
              </option>
            ))}
          </select>
        </label>
        <label>
          Color
          <select
            aria-label="Drawing color"
            value={color}
            disabled={!writable}
            onChange={(event) => setColor(event.target.value)}
          >
            {canvasColors.map((color, index) => (
              <option key={color} value={color}>
                {['Ink', 'Purple', 'Orange', 'Red', 'Blue', 'White'][index]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Stroke
          <input
            type="number"
            min={1}
            max={12}
            value={stroke}
            disabled={!writable}
            onChange={(event) => setStroke(Math.max(1, Math.min(12, Number(event.target.value))))}
          />
        </label>
        {tool === 'text' && (
          <label>
            Canvas text
            <input
              maxLength={canvasLimits.text}
              value={text}
              disabled={!writable}
              onChange={(event) => setText(event.target.value)}
            />
          </label>
        )}
        <button
          type="button"
          className="text-button"
          onClick={() => setView((old) => ({ ...old, zoom: Math.min(4, old.zoom * 1.25) }))}
        >
          Zoom in
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => setView((old) => ({ ...old, zoom: Math.max(0.25, old.zoom / 1.25) }))}
        >
          Zoom out
        </button>
        <button
          type="button"
          className="text-button"
          onClick={() => setView({ x: 0, y: 0, zoom: 1 })}
        >
          Reset view
        </button>
      </div>
      <svg
        role="img"
        aria-label="Shared whiteboard drawing surface"
        tabIndex={0}
        className="mt-3 w-full rounded-lg border border-border"
        style={{ aspectRatio: '5/3', touchAction: 'none', background: '#f7f5fb' }}
        viewBox={`${view.x} ${view.y} ${1000 / view.zoom} ${600 / view.zoom}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          operation.current = null;
          setPreview(null);
        }}
        onPointerLeave={() => providerRef.current?.awareness?.setLocalStateField('drawing', null)}
        onKeyDown={(event) => {
          if (!writable) return;
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            remove();
          }
          if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
            event.preventDefault();
            nudge(
              event.key === 'ArrowLeft' ? -10 : event.key === 'ArrowRight' ? 10 : 0,
              event.key === 'ArrowUp' ? -10 : event.key === 'ArrowDown' ? 10 : 0,
            );
          }
        }}
      >
        <title>Collaborative meeting canvas</title>
        {objects
          .filter((shape) => shape.id !== preview?.id)
          .map((shape) => (
            <g key={shape.id} data-object={shape.id} opacity={selected === shape.id ? 0.65 : 1}>
              <ShapeDrawing shape={shape} />
            </g>
          ))}
        {preview && (
          <g data-object={preview.id}>
            <ShapeDrawing shape={preview} />
          </g>
        )}
        {presence
          .filter((user) => user.x !== undefined && user.y !== undefined)
          .map((user) => (
            <g key={user.id} pointerEvents="none">
              <circle cx={user.x} cy={user.y} r={5 / view.zoom} fill={user.color} />
              <text
                x={(user.x ?? 0) + 10 / view.zoom}
                y={user.y}
                fill={user.color}
                fontSize={14 / view.zoom}
              >
                {user.name}
              </text>
            </g>
          ))}
      </svg>
      <div className="artifact-filter mt-3 flex flex-wrap items-end gap-3">
        <label>
          Selected object
          <select
            aria-label="Selected object"
            value={selected ?? ''}
            onChange={(event) => setSelected(event.target.value || null)}
          >
            <option value="">None</option>
            {objects.map((shape, index) => (
              <option key={shape.id} value={shape.id}>
                {shape.kind} {index + 1}
                {shape.text ? `: ${shape.text.slice(0, 30)}` : ''}
              </option>
            ))}
          </select>
        </label>
        {[
          ['Left', -10, 0],
          ['Right', 10, 0],
          ['Up', 0, -10],
          ['Down', 0, 10],
        ].map(([label, x, y]) => (
          <button
            key={label}
            type="button"
            className="text-button"
            disabled={!writable || !selected}
            onClick={() => nudge(Number(x), Number(y))}
          >
            Move {label}
          </button>
        ))}
        <button
          type="button"
          className="text-button"
          disabled={!writable || !selected}
          onClick={remove}
        >
          Delete selected object
        </button>
      </div>
      <p className="text-sm mt-3">
        {objects.length} objects · {presence.length} other connected{' '}
        {presence.length === 1 ? 'client' : 'clients'}. Pointer previews stay local; finished
        objects sync and save. Use object selection and movement buttons for keyboard operation.
        This proof of concept has no historical restore or undo.
      </p>
    </div>
  );
}
