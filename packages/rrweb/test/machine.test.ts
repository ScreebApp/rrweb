import mitt from 'mitt';
import {
  createPlayerService,
  discardPriorSnapshots,
} from '../src/replay/machine';
import { Timer } from '../src/replay/timer';
import { sampleEvents } from './utils';
import type { Emitter, eventWithTime } from '@rrweb/types';
import { EventType } from '@rrweb/types';

const events = sampleEvents.filter(
  (e) => ![EventType.DomContentLoaded, EventType.Load].includes(e.type),
);
const nextEvents = events.map((e) => ({
  ...e,
  timestamp: e.timestamp + 1000,
}));
const nextNextEvents = nextEvents.map((e) => ({
  ...e,
  timestamp: e.timestamp + 1000,
}));

describe('get last session', () => {
  it('will return all the events when there is only one session', () => {
    expect(discardPriorSnapshots(events, events[0].timestamp)).toEqual(events);
  });

  it('will return last session when there is more than one in the events', () => {
    const multiple = events.concat(nextEvents).concat(nextNextEvents);
    expect(
      discardPriorSnapshots(
        multiple,
        nextNextEvents[nextNextEvents.length - 1].timestamp,
      ),
    ).toEqual(nextNextEvents);
  });

  it('will return last session when baseline time is future time', () => {
    const multiple = events.concat(nextEvents).concat(nextNextEvents);
    expect(
      discardPriorSnapshots(
        multiple,
        nextNextEvents[nextNextEvents.length - 1].timestamp + 1000,
      ),
    ).toEqual(nextNextEvents);
  });

  it('will not restart from a Meta that has no full snapshot of its own', () => {
    const last = events[events.length - 1].timestamp;
    const routeChange = {
      type: EventType.Meta,
      data: { href: 'http://localhost/next', width: 1000, height: 800 },
      timestamp: last + 100,
    } as eventWithTime;
    const later = events.map((e) => ({ ...e, timestamp: e.timestamp + 60000 }));
    const all = [...events, routeChange, ...later];
    expect(discardPriorSnapshots(all, last + 200)).toEqual(all);
    expect(
      discardPriorSnapshots(all, later[later.length - 1].timestamp),
    ).toEqual(later);
  });

  it('will return all sessions when baseline time is prior time', () => {
    expect(discardPriorSnapshots(events, events[0].timestamp - 1000)).toEqual(
      events,
    );
  });
});

describe('add event', () => {
  const firstTimestamp = events[0].timestamp;
  const lastTimestamp = events[events.length - 1].timestamp;

  // The service starts paused with an idle timer, which is the state a replayer
  // fed by a stream sits in between plays.
  const setup = (baselineTime: number) => {
    const casted: eventWithTime[] = [];
    const service = createPlayerService(
      {
        events: [...events],
        timer: new Timer([], { speed: 1 }),
        timeOffset: 0,
        baselineTime,
        lastPlayedEvent: null,
      },
      {
        getCastFn: (event) => () => {
          casted.push(event);
        },
        applyEventsSynchronously: (batch) => {
          casted.push(...batch);
        },
        emitter: mitt() as Emitter,
      },
    );
    service.start();
    return { service, casted };
  };

  const futureEvent = {
    ...events[events.length - 1],
    timestamp: lastTimestamp + 60_000,
  } as eventWithTime;

  it('does not cast an event streamed ahead of the playhead', () => {
    const { service, casted } = setup(firstTimestamp);

    service.send({ type: 'ADD_EVENT', payload: { event: futureEvent } });

    expect(casted).toEqual([]);
    expect(service.state.context.events).toContain(futureEvent);
  });

  it('does not cast an event streamed ahead of a playhead on the tail', () => {
    expect(lastTimestamp).toBeGreaterThan(firstTimestamp);
    const { service, casted } = setup(lastTimestamp);

    service.send({ type: 'ADD_EVENT', payload: { event: futureEvent } });

    expect(casted).toEqual([]);
  });

  it('casts an event streamed behind the playhead', () => {
    const { service, casted } = setup(lastTimestamp + 60_000);
    const pastEvent = {
      ...events[events.length - 1],
      timestamp: firstTimestamp + 10,
    } as eventWithTime;

    service.send({ type: 'ADD_EVENT', payload: { event: pastEvent } });

    expect(casted).toEqual([pastEvent]);
  });
});
