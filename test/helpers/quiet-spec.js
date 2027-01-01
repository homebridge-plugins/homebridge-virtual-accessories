import { compose } from 'node:stream';
import { spec } from 'node:test/reporters';

async function* filterPassingTests(events) {
  for await (const event of events) {
    // Spec pairs start events with results. Drop starts so filtered passes leave no unmatched events.
    if (event.type === 'test:start') {
      continue;
    }
    if (event.type === 'test:pass' && event.data.skip === undefined && event.data.todo === undefined) {
      continue;
    }
    yield event;
  }
}

export default async function* quietSpec(events) {
  yield* compose(filterPassingTests(events), new spec());
}
