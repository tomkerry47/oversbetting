const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const { renderToStaticMarkup } = require('react-dom/server');
const { outputText } = ts.transpileModule(fs.readFileSync('src/components/PendingFines.tsx','utf8'), {
  compilerOptions: { module:ts.ModuleKind.CommonJS, target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.ReactJSX },
});
const component = {};
new Function('exports','require',outputText)(component,require);
const row = (status, period) => ({ player_name:'Tommy',live:{status,period,minute:48},
  fixture:{match_status:'LIVE',home_team:'A',away_team:'B',home_score:0,away_score:0} });
const render = (...rows) => renderToStaticMarkup(component.default({rows}));
test('hide the whole panel until play resumes after half-time',()=>{
  for(const status of ['NS','1sthalf','LIVE','HT','halftime','paused','PST']) assert.equal(render(row(status)), '');
  assert.equal(render(row('halftime',2)), '');
  assert.match(render(row('inprogress',2)),/£5.00/);
});
test('only eligible games contribute to double fines across staggered kick-offs',()=>{
  assert.match(render(row('2ndhalf'),row('HT')), /Pending fines · £5.00/);
  assert.match(render(row('second half'),row('FT')), /Pending fines · £20.00/);
});
