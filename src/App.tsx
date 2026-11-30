import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import eventData from './events.json';
import { countdown, elapsedSince, eventDateTime, formatEventDates, validateEvents, type CountdownEvent } from './events';

// Vite removes this import and the entire editor from production builds.
const EventEditor = import.meta.env.DEV ? lazy(() => import('./EventEditor')) : null;

export default function App() {
  const [now, setNow] = useState(Date.now);
  const displayZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const events = useMemo(() => validateEvents(eventData).map((event) => {
    const date = eventDateTime(event);
    return {
      ...event,
      target: date.toMillis(),
      dates: formatEventDates(date, event.time !== undefined, displayZone),
    };
  }).sort((a, b) => a.target - b.target), [eventData, displayZone]);

  useEffect(() => {
    const update = () => setNow(Date.now());
    const interval = window.setInterval(update, 1000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  // Start on the event named in the URL, otherwise the next one still to come.
  const [selectedId, setSelectedId] = useState(() => {
    const requested = hashId();
    return events.find((event) => event.id === requested)?.id
      ?? events.find((event) => event.target > now)?.id
      ?? events.at(-1)?.id;
  });
  const selected = events.find((event) => event.id === selectedId) ?? events[0];

  useEffect(() => {
    const followHash = () => {
      const requested = hashId();
      if (events.some((event) => event.id === requested)) setSelectedId(requested);
    };
    window.addEventListener('hashchange', followHash);
    return () => window.removeEventListener('hashchange', followHash);
  }, [events]);

  const select = (id: string) => {
    setSelectedId(id);
    history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  };

  return (
    <>
      <main className="countdowns" aria-label="Circles">
        {events.length > 1 && selected && <EventTabs events={events} selectedId={selected.id} onSelect={select} />}
        {selected && (
          <div
            className="event-panel"
            id="event-panel"
            role={events.length > 1 ? 'tabpanel' : undefined}
            aria-labelledby={events.length > 1 ? tabId(selected.id) : undefined}
          >
            <CountdownCard key={selected.id} event={selected} now={now} />
          </div>
        )}
        {events.length === 0 && <p className="empty">No upcoming moments, just yet.</p>}
      </main>
      {EventEditor && <Suspense fallback={null}><EventEditor events={events} /></Suspense>}
    </>
  );
}

function hashId() {
  try {
    return decodeURIComponent(window.location.hash.slice(1));
  } catch {
    return '';
  }
}

const tabId = (id: string) => `tab-${encodeURIComponent(id)}`;

type DisplayEvent = CountdownEvent & { target: number; dates: ReturnType<typeof formatEventDates> };

interface EventTabsProps {
  events: DisplayEvent[];
  selectedId: string;
  onSelect: (id: string) => void;
}

function EventTabs({ events, selectedId, onSelect }: EventTabsProps) {
  const list = useRef<HTMLDivElement>(null);

  // On narrow screens the tabs scroll sideways; bring the starting tab into view.
  useEffect(() => {
    const tab = list.current?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (tab && list.current) list.current.scrollLeft = tab.offsetLeft - list.current.offsetLeft - 16;
  }, []);

  const move = (event: KeyboardEvent) => {
    const index = events.findIndex(({ id }) => id === selectedId);
    const next = {
      ArrowLeft: index - 1,
      ArrowRight: index + 1,
      Home: 0,
      End: events.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const target = events[(next + events.length) % events.length];
    onSelect(target.id);
    document.getElementById(tabId(target.id))?.focus();
  };

  return (
    <div className="event-tabs" role="tablist" aria-label="Events" ref={list} onKeyDown={move}>
      {events.map((event) => {
        const isSelected = event.id === selectedId;
        return (
          <button
            key={event.id}
            id={tabId(event.id)}
            className="event-tab"
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls="event-panel"
            tabIndex={isSelected ? 0 : -1}
            onClick={() => onSelect(event.id)}
          >
            <span className="event-tab-name">{event.name}</span>
            <time className="event-tab-date" dateTime={event.dates.local.dateTime}>{event.dates.local.label}</time>
          </button>
        );
      })}
    </div>
  );
}

interface CountdownCardProps {
  event: DisplayEvent;
  now: number;
}

function CountdownCard({ event, now }: CountdownCardProps) {
  const headingId = useId();
  const { local, original } = event.dates;
  const reached = now >= event.target;
  const duration = reached ? elapsedSince(event.target, now) : countdown(event.target, now);

  return (
    <article className="event" aria-labelledby={headingId}>
      <h1 id={headingId}>{event.name}</h1>
      <div className="event-date">
        <div>
          {original && 'Local · '}
          <time dateTime={local.dateTime}>{local.label}</time>
        </div>
        {original && (
          <div className="event-source-date">
            Event · <time dateTime={original.dateTime}>{original.label}</time> ({event.timeZone})
          </div>
        )}
      </div>
      <div className="clock" role="timer" aria-label={reached ? `Time since ${event.name}` : `${event.name} countdown`}>
        {Object.entries(duration).map(([unit, value]) => (
          <div className="clock-unit" key={unit}>
            <span className="clock-number">{String(value).padStart(2, '0')}</span>
            <span className="clock-label">{unit}</span>
          </div>
        ))}
      </div>
      {reached && <p className="elapsed">Time since</p>}
    </article>
  );
}
