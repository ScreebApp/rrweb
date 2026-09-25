import * as fs from 'fs';
import * as path from 'path';
import type * as puppeteer from 'puppeteer';
import { vi } from 'vitest';
import {
  EventType,
  IncrementalSource,
  type eventWithTime,
  type mutationData,
  type styleSheetRuleData,
} from '@rrweb/types';
import { launchPuppeteer, waitForRAF } from '../utils';

// rrweb runs inside a same-origin iframe and records the top window through the `win` option,
// the way a tag loaded in its own iframe records the host page.
describe('record with the win option', function () {
  vi.setConfig({ testTimeout: 20_000 });

  let browser: puppeteer.Browser;
  let page: puppeteer.Page;
  let code: string;
  let events: eventWithTime[];

  beforeAll(async () => {
    browser = await launchPuppeteer();
    code = fs.readFileSync(
      path.resolve(__dirname, '../../dist/rrweb.umd.cjs'),
      'utf8',
    );
  });

  afterAll(async () => {
    await browser.close();
  });

  beforeEach(async () => {
    page = await browser.newPage();
    events = [];
    await page.exposeFunction('emit', (e: eventWithTime) => {
      events.push(e);
    });
    await page.goto('about:blank');
    await page.setContent(`
      <html>
        <head>
          <style>@supports (display: grid) { @media (min-width: 1px) { .a { color: blue; } } }</style>
        </head>
        <body>
          <input type="text" />
          <div id="host"></div>
          <iframe srcdoc="<p>recorder frame</p>"></iframe>
        </body>
      </html>
    `);
    const frame = page.frames()[1];
    await frame.waitForSelector('p');
    await frame.evaluate(code);
    await frame.evaluate(() => {
      const w = window as unknown as {
        rrweb: { record: (o: Record<string, unknown>) => void };
        emit: (e: unknown) => void;
      };
      w.rrweb.record({ emit: w.emit, win: window.top });
    });
    await waitForRAF(page);
  });

  afterEach(async () => {
    await page.close();
  });

  const incremental = (source: IncrementalSource) =>
    events.filter(
      (e) =>
        e.type === EventType.IncrementalSnapshot &&
        (e.data as { source: IncrementalSource }).source === source,
    );

  it('snapshots the top document, not its own frame', () => {
    const full = events.find((e) => e.type === EventType.FullSnapshot);
    expect(full).toBeDefined();
    const serialized = JSON.stringify(full);
    expect(serialized).toContain('"id":"host"');
    const meta = events.find((e) => e.type === EventType.Meta);
    expect((meta?.data as { href: string }).href).toBe('about:blank');
  });

  it('records input and mutations of the top document', async () => {
    await page.type('input', 'a');
    await page.evaluate(() => {
      const div = document.createElement('div');
      div.textContent = 'added in top';
      document.body.appendChild(div);
    });
    await waitForRAF(page);

    expect(
      incremental(IncrementalSource.Input).some(
        (e) => (e.data as { text: string }).text === 'a',
      ),
    ).toBe(true);
    expect(JSON.stringify(incremental(IncrementalSource.Mutation))).toContain(
      'added in top',
    );
  });

  it('observes shadow roots the top document attaches after recording started', async () => {
    await page.evaluate(() => {
      const root = document.getElementById('host')!.attachShadow({
        mode: 'open',
      });
      const span = document.createElement('span');
      root.appendChild(span);
      // A change inside the shadow root only reaches rrweb if attachShadow was patched.
      span.textContent = 'inside shadow';
    });
    await waitForRAF(page);

    const adds = incremental(IncrementalSource.Mutation).flatMap(
      (e) => (e.data as mutationData).adds,
    );
    expect(adds.some((a) => a.node.isShadow)).toBe(true);
    expect(JSON.stringify(incremental(IncrementalSource.Mutation))).toContain(
      'inside shadow',
    );
  });

  it('locates a rule inserted two grouping rules deep in the top document', async () => {
    await page.evaluate(() => {
      const supports = document.styleSheets[0].cssRules[0] as CSSSupportsRule;
      const media = supports.cssRules[0] as CSSMediaRule;
      media.insertRule('.b { color: red; }', 0);
    });
    await waitForRAF(page);

    const rules = incremental(IncrementalSource.StyleSheetRule).flatMap(
      (e) => (e.data as styleSheetRuleData).adds || [],
    );
    expect(rules.map((r) => r.index)).toContainEqual([0, 0, 0]);
  });
});
