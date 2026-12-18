/* Fixture-only UI regression. Run with react-test-renderer 18.3.1 available
   to Node: node --test tests/fixtures/multihopper-quote.cjs */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { createRequire } = require('node:module');
const React = createRequire(require.resolve('react-test-renderer'))('react');
const { act, create } = require('react-test-renderer');
const ts = require('typescript');

test('quote edits clear results and ignore stale estimate and price responses', async () => {
  const requests = [];
  const imports = {
    react: React,
    'lucide-react': new Proxy({}, { get: () => () => null }),
    '@/lib/useVisibilityPolling': { useVisibilityPolling() {} },
    '@/lib/operatorAuth': {
      operatorFetch(url, options) {
        if (url.endsWith('=status')) return Promise.resolve(Response.json(null));
        if (url.endsWith('=list')) return Promise.resolve(Response.json({ routes: [] }));
        assert.match(url, /=(estimate|route-check)$/);
        return new Promise(resolve => requests.push({
          body: JSON.parse(options.body), reply: data => resolve(Response.json(data)),
        }));
      },
    },
  };
  const source = readFileSync(path.resolve(__dirname, '../../src/components/MultiHopperPanel.tsx'), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('exports', 'require', 'React', outputText)(exports, name => {
    assert.ok(Object.hasOwn(imports, name), 'Unexpected fixture import: ' + name);
    return imports[name];
  }, React);
  let panel;
  await act(async () => { panel = create(React.createElement(exports.default)); });
  const button = name => panel.root.findAllByType('button').find(node => node.children.includes(name));
  const click = name => act(async () => {
    const target = button(name);
    assert.ok(target, 'Missing button: ' + name);
    assert.equal(target.props.disabled, false);
    target.props.onClick();
  });
  const change = (label, value) => act(async () => {
    const field = panel.root.findAllByType('label').find(node => node.children.includes(label));
    assert.ok(field, 'Missing label: ' + label);
    field.find(node => node.type === 'input' || node.type === 'select').props.onChange({ target: { value } });
  });
  const reply = (i, value) => act(async () => requests[i].reply(value));
  const quote = hopAmountRaw => ({ source: 'local', estimate: { hopAmountRaw } });
  const check = 'Check price with CoinGecko';
  const hasQuote = () => panel.root.findAllByType('h3').some(node => node.children.includes('CoinGecko price check'));

  try {
    await click('Estimate fees');
    await reply(0, quote('99500000'));
    await click(check);
    assert.deepEqual(requests[1].body, { token: 'SOL', amount: 0.1, fee: 0.0005, received: 0.0995 });
    await change('Amount', '0.2');
    assert.equal(hasQuote(), false);
    await click('Estimate fees');
    await reply(2, quote('199000000'));
    assert.ok(button(check));
    await reply(1, { midUsd: 123, check: {
      amountUsd: 12.3, feeUsd: 0.1, feePctOfValue: 0.5,
      feeDeviationUsd: 0, receivedUsd: 12.2, receivedPctOfValue: 99.5,
    } });
    assert.doesNotMatch(JSON.stringify(panel.toJSON()), /Routed value/);

    await click('Estimate fees');
    await change('Token', 'USDC');
    await click('Estimate fees');
    await reply(4, quote('199000'));
    await reply(3, quote('191000000'));
    await click(check);
    assert.deepEqual(requests[5].body, { token: 'USDC', amount: 0.2, fee: 0.001, received: 0.199 });

    await change('Hops (3–10)', '4');
    assert.equal(hasQuote(), false);
    await click('Estimate fees');
    assert.equal(requests[6].body.hops, 4);
    await change('Destinations', '2');
    await reply(6, quote('199000'));
    assert.equal(hasQuote(), false);
    await click('Estimate fees');
    assert.equal(requests[7].body.destinationCount, 2);
  } finally {
    await act(async () => panel.unmount());
  }
});
