import { LANG, t, localNames } from './i18n.js?version=11';
import { normalize, levenshtein, tolerance, allCapitalsAreCorrect } from './answers.js?version=11';
import { capitalNames, capitalAnswerGroups } from './capitals.js?version=11';
import { shuffled } from './flags.js?version=11';

const MAP_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json';
const STORAGE_KEY = 'name-the-countries';

// Features that are shown but not part of the quiz. The quiz covers the 193 UN member states
// plus Kosovo, Taiwan and Vatican.
const EXCLUDED = new Set([
  'Antarctica', 'Siachen Glacier', 'Ashmore and Cartier Is.', 'Indian Ocean Ter.',
  'Heard I. and McDonald Is.', 'Fr. S. Antarctic Lands', 'Br. Indian Ocean Ter.',
  'S. Geo. and the Is.',
  // Disputed
  'Palestine',
  // Dependent territories
  'Åland', 'American Samoa', 'Anguilla', 'Aruba', 'Bermuda', 'British Virgin Is.', 'Cayman Is.',
  'Cook Is.', 'Curaçao', 'Faeroe Is.', 'Falkland Is.', 'Fr. Polynesia', 'Greenland', 'Guam',
  'Guernsey', 'Hong Kong', 'Isle of Man', 'Jersey', 'Macao', 'Montserrat', 'N. Mariana Is.',
  'New Caledonia', 'Niue', 'Norfolk Island', 'Pitcairn Is.', 'Puerto Rico', 'Saint Helena',
  'Sint Maarten', 'St. Pierre and Miquelon', 'St-Barthélemy', 'St-Martin', 'Turks and Caicos Is.',
  'U.S. Virgin Is.', 'Wallis and Futuna Is.',
]);

// Regions merged into the state they belong to (dissolving the shared border).
const MERGES = [['N. Cyprus', 'Cyprus'], ['Somaliland', 'Somalia'], ['W. Sahara', 'Morocco']];

// Tuvalu is missing from the 50m data, so its main atolls are added as small hexagons: [lon, lat].
const TUVALU_ATOLLS = [
  [176.13, -5.68], [176.32, -6.29], [177.34, -6.11], [177.16, -7.24],
  [178.68, -7.48], [178.37, -8.0], [179.19, -8.52], [179.83, -9.38],
];

const MAX_ZOOM = 300;
const MAX_CARD_FOCUS_ZOOM = 14;

// Map name -> [display name, ...accepted alternatives]
const ALIASES = {
  'United States of America': ['United States', 'USA', 'US', 'America'],
  'United Kingdom': ['United Kingdom', 'UK', 'Great Britain', 'Britain'],
  'United Arab Emirates': ['United Arab Emirates', 'UAE', 'Emirates'],
  'N. Mariana Is.': ['Northern Mariana Islands'],
  'U.S. Virgin Is.': ['U.S. Virgin Islands', 'US Virgin Islands', 'United States Virgin Islands'],
  'Falkland Is.': ['Falkland Islands', 'Falklands', 'Malvinas'],
  'Faeroe Is.': ['Faroe Islands', 'Faroes', 'Faeroe Islands'],
  'Wallis and Futuna Is.': ['Wallis and Futuna'],
  'Pitcairn Is.': ['Pitcairn Islands', 'Pitcairn'],
  'Turkey': ['Turkey', 'Türkiye'],
  'Timor-Leste': ['Timor-Leste', 'East Timor'],
  'eSwatini': ['Eswatini', 'Swaziland'],
  'S. Sudan': ['South Sudan'],
  'South Korea': ['South Korea', 'Korea', 'Republic of Korea'],
  'North Korea': ['North Korea', 'DPRK'],
  'São Tomé and Principe': ['São Tomé and Príncipe', 'Sao Tome'],
  'St. Vin. and Gren.': ['Saint Vincent and the Grenadines', 'Saint Vincent'],
  'St. Kitts and Nevis': ['Saint Kitts and Nevis', 'Saint Kitts'],
  'Russia': ['Russia', 'Russian Federation'],
  'Netherlands': ['Netherlands', 'Holland'],
  'Czechia': ['Czechia', 'Czech Republic'],
  'Macedonia': ['North Macedonia', 'Macedonia'],
  'Laos': ['Laos', 'Lao PDR'],
  "Côte d'Ivoire": ["Côte d'Ivoire", 'Ivory Coast'],
  'Dem. Rep. Congo': ['DR Congo', 'Democratic Republic of the Congo', 'Democratic Republic of Congo', 'DRC', 'Congo-Kinshasa', 'Zaire'],
  'Congo': ['Republic of the Congo', 'Congo', 'Republic of Congo', 'Congo-Brazzaville', 'Congo Republic'],
  'Central African Rep.': ['Central African Republic', 'CAR'],
  'Cabo Verde': ['Cabo Verde', 'Cape Verde'],
  'Myanmar': ['Myanmar', 'Burma'],
  'Bosnia and Herz.': ['Bosnia and Herzegovina', 'Bosnia'],
  'Antigua and Barb.': ['Antigua and Barbuda', 'Antigua'],
  'Dominican Rep.': ['Dominican Republic'],
  'Eq. Guinea': ['Equatorial Guinea'],
  'W. Sahara': ['Western Sahara'],
  'Fr. Polynesia': ['French Polynesia'],
  'St. Pierre and Miquelon': ['Saint Pierre and Miquelon'],
  'St-Martin': ['Saint Martin'],
  'St-Barthélemy': ['Saint Barthélemy', 'Saint Barts'],
  'N. Cyprus': ['Northern Cyprus'],
  'Vatican': ['Vatican City', 'Vatican', 'Holy See'],
  'Micronesia': ['Micronesia', 'Federated States of Micronesia'],
  'Palestine': ['Palestine', 'State of Palestine'],
  'Brunei': ['Brunei', 'Brunei Darussalam'],
  'Iran': ['Iran', 'Persia'],
  'Syria': ['Syria', 'Syrian Arab Republic'],
  'Vietnam': ['Vietnam', 'Viet Nam'],
  'Macao': ['Macao', 'Macau'],
  'Åland': ['Åland', 'Åland Islands'],
  'China': ['China', "People's Republic of China", 'PRC'],
  'Ireland': ['Ireland', 'Republic of Ireland', 'Eire'],
  'Kyrgyzstan': ['Kyrgyzstan', 'Kyrgyz Republic'],
  'Saint Helena': ['Saint Helena', 'St Helena'],
};

let svg;
let viewport;
let countryLayer;
let labelLayer;
let capitalLayer;
const statusEl = document.getElementById('status');
const evaluateBtn = document.getElementById('evaluate');
const evaluateInlineBtn = document.getElementById('evaluate-inline');
const resetBtn = document.getElementById('reset');
const restartBtn = document.getElementById('restart');
const form = document.getElementById('namer');
const input = document.getElementById('guess');
const tooltip = document.getElementById('tooltip');

export let countries = [];  // quiz countries: { key, display, names[], feature, anchor }
export function countryDistance(fromKey, toKey) {
  return d3.geoDistance(byKey.get(fromKey).center, byKey.get(toKey).center);
}
let byKey = new Map();
let guesses = new Map();     // key -> typed text
let results = null;          // key -> 'correct' | 'wrong' (after evaluation)
let selected = null;
let focusOnSettle = false;   // selected via a jump: keep re-fitting it while the keyboard settles
let zoomK = 1;
let zoom = null;
let homeTransform = null;
const header = document.querySelector('header');
const footer = document.querySelector('footer');
const introDialog = document.getElementById('intro');
const resultDialog = document.getElementById('result');
let cardMode = false;
let learningMode = false;
let cardCapitalMarkers = true;
let cardCountry = null;
let projection = null;
let challengeSubject = 'countries';
let challengeSelection = null;
const flagBoard = document.getElementById('flag-board');
const flagGrid = document.getElementById('flag-grid');
let flagOrder = [];
let flagFilter = 'all';

function challengeStorageKey() {
  if (challengeSubject === 'flags') return 'world-map-challenge-flags-v2';
  return challengeSubject === 'countries' ? STORAGE_KEY : `world-map-challenge-${challengeSubject}`;
}

// A guess is correct if its closest match among all countries is this one (within typo tolerance).
export function isCorrect(country, guess) {
  const g = normalize(guess);
  if (!g) return false;
  let best = null, bestDist = Infinity, ambiguous = false;
  for (const c of countries) {
    for (const n of c.names) {
      const d = levenshtein(g, n);
      if (d < bestDist) { best = c; bestDist = d; ambiguous = false; }
      else if (d === bestDist && c !== best) ambiguous = true;
    }
  }
  return !ambiguous && best === country && bestDist <= tolerance(g.length);
}

// English names (and aliases) are always accepted; German/Czech names are added for those languages.
function namesFor(mapName) {
  const list = ALIASES[mapName] || [mapName.replace(/ Is\.$/, ' Islands')];
  const local = localNames(mapName);
  const display = local[0] || list[0];
  const raw = [mapName, ...list, ...local];
  for (const n of local) {
    if (/[äöü]/i.test(n)) raw.push(n.replace(/[äöüÄÖÜ]/g, c => ({ ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' }[c])));
  }
  const all = new Set(raw.map(normalize));
  for (const n of [...all]) {
    if (n.endsWith(' islands')) all.add(n.slice(0, -' islands'.length));
  }
  return { display, names: [...all] };
}

// Largest polygon of a country, used for the label anchor (avoids e.g. France's label landing in the Atlantic).
function mainPart(feature) {
  const g = feature.geometry;
  if (g.type !== 'MultiPolygon') return feature;
  let best = null, bestArea = -1;
  for (const coords of g.coordinates) {
    const poly = { type: 'Polygon', coordinates: coords };
    const a = d3.geoArea(poly);
    if (a > bestArea) { bestArea = a; best = poly; }
  }
  return best;
}

function capitalPart(country) {
  const main = mainPart(country.feature);
  const point = country.capitalPoints[0];
  if (d3.geoContains(main, point) || country.feature.geometry.type !== 'MultiPolygon') return main;
  const parts = country.feature.geometry.coordinates.map(coordinates => ({ type: 'Polygon', coordinates }));
  return parts.find(part => d3.geoContains(part, point)) ||
    d3.least(parts, part => d3.geoDistance(d3.geoCentroid(part), point));
}

// Screen box of a country: its largest part plus every part chained to it within `gap` pixels.
// Archipelagos stay whole, while far-away overseas parts (e.g. French Guiana for France) are left out.
function countryBox(feature, part, path, gap) {
  // Bounds from the projected outline points, ignoring points on the far side of the 180° meridian
  // (Russia's and Fiji's outlines cross it, which would otherwise span the whole map).
  const projection = path.projection();
  const mainGeom = part.type === 'Feature' ? part.geometry : part;
  const mainLon = d3.geoCentroid(mainGeom)[0];
  const boundsOf = poly => {
    const pts = poly.coordinates[0].filter(([lon]) => Math.abs(lon - mainLon) <= 180).map(projection);
    if (!pts.length) return null;
    return [[d3.min(pts, p => p[0]), d3.min(pts, p => p[1])], [d3.max(pts, p => p[0]), d3.max(pts, p => p[1])]];
  };
  let box = boundsOf(mainGeom);
  if (feature.geometry.type !== 'MultiPolygon') return box;
  let rest = feature.geometry.coordinates.map(coordinates => boundsOf({ coordinates })).filter(Boolean);
  const near = b => b[0][0] - gap <= box[1][0] && b[1][0] + gap >= box[0][0] && b[0][1] - gap <= box[1][1] && b[1][1] + gap >= box[0][1];
  for (let grew = true; grew;) {
    grew = false;
    rest = rest.filter(b => {
      if (!near(b)) return true;
      box = [[Math.min(box[0][0], b[0][0]), Math.min(box[0][1], b[0][1])], [Math.max(box[1][0], b[1][0]), Math.max(box[1][1], b[1][1])]];
      grew = true;
      return false;
    });
  }
  return box;
}

function save() {
  try {
    localStorage.setItem(challengeStorageKey(), JSON.stringify([...guesses]));
  } catch (error) {
    document.getElementById('notice').hidden = false;
    document.getElementById('notice').textContent = t('storageError');
    console.error(error);
  }
}

function load() {
  try {
    guesses = new Map(JSON.parse(localStorage.getItem(challengeStorageKey())) || []);
    for (const [key, value] of guesses) {
      if (!byKey.has(key)) guesses.delete(key);
      else if (typeof value !== 'string') {
        throw new Error('Invalid saved challenge answer');
      }
    }
  } catch (error) {
    guesses = new Map();
    document.getElementById('notice').hidden = false;
    document.getElementById('notice').textContent = t('storageError');
    console.error(error);
  }
}

function render() {
  if (cardMode) {
    countryLayer.selectAll('path.quiz')
      .attr('class', d => `country quiz${d.key === selected ? ' selected' : ''}`);
    labelLayer.selectAll('text').remove();
    capitalLayer.selectAll('circle')
      .data(cardCapitalMarkers ? cardCountry?.capitalPoints || [] : [])
      .join('circle')
      .attr('class', 'capital-marker')
      .attr('cx', d => projection(d)[0])
      .attr('cy', d => projection(d)[1]);
    updateLabelSize();
    return;
  }
  capitalLayer.selectAll('circle')
    .data(challengeSubject === 'capitals' && selected ? byKey.get(selected).capitalPoints : [])
    .join('circle')
    .attr('class', 'capital-marker')
    .attr('cx', d => projection(d)[0])
    .attr('cy', d => projection(d)[1]);
  countryLayer.selectAll('path.quiz')
    .attr('class', d => {
      const cls = ['country', 'quiz'];
      if (results) cls.push(results.get(d.key) || 'missed');
      else if (d.key === selected) cls.push('selected');
      else if (guesses.has(d.key)) cls.push('named');
      return cls.join(' ');
    });

  const labeled = challengeSubject === 'flags' ? [] : countries.filter(c => guesses.has(c.key));
  labelLayer.selectAll('text')
    .data(labeled, d => d.key)
    .join('text')
    .attr('class', 'label')
    .attr('x', d => d.anchor[0])
    .attr('y', d => d.anchor[1])
    .text(d => guesses.get(d.key));
  updateLabelSize();

  if (results) {
    const correct = [...results.values()].filter(v => v === 'correct').length;
    statusEl.textContent = t('score', { correct, total: countries.length });
  } else {
    statusEl.textContent = t('named', { n: guesses.size, total: countries.length });
  }
  evaluateBtn.disabled = !!results || guesses.size === 0;
  evaluateBtn.hidden = !!results;
  resetBtn.hidden = !results;
  restartBtn.hidden = !!results || guesses.size === 0;
  evaluateInlineBtn.hidden = !!results || guesses.size === 0;
  if (challengeSubject === 'flags') renderFlags();
}

function buildFlags() {
  flagOrder = shuffled(countries);
  flagFilter = 'all';
  flagGrid.replaceChildren();
  for (const [i, country] of flagOrder.entries()) {
    const row = document.createElement('form');
    row.className = 'flag-card';
    const number = document.createElement('label');
    number.htmlFor = `flag-guess-${i}`;
    number.className = 'flag-number';
    number.textContent = String(i + 1);
    const image = document.createElement('img');
    image.src = `flags/${country.code}.svg`;
    image.alt = t('flagOption', { n: i + 1 });
    image.className = 'flag';
    image.addEventListener('error', () => {
      const notice = document.getElementById('notice');
      notice.hidden = false;
      notice.textContent = t('flagError');
    });
    const field = document.createElement('input');
    field.id = number.htmlFor;
    field.placeholder = t('placeholder');
    field.setAttribute('aria-label', `${t('flagOption', { n: i + 1 })}: ${t('placeholder')}`);
    field.autocomplete = 'off';
    field.setAttribute('autocorrect', 'off');
    field.setAttribute('autocapitalize', 'words');
    field.spellcheck = false;
    const actions = document.createElement('div');
    actions.className = 'flag-card-actions';
    const saveButton = document.createElement('button');
    saveButton.type = 'submit';
    saveButton.textContent = t('save');
    const clearButton = document.createElement('button');
    clearButton.type = 'button';
    clearButton.textContent = t('clear');
    const state = document.createElement('p');
    state.className = 'flag-state';
    row.append(number, image, field, actions, state);
    actions.append(saveButton, clearButton);
    row.addEventListener('submit', event => {
      event.preventDefault();
      if (results) return;
      const text = field.value.trim();
      if (text) guesses.set(country.key, text);
      else guesses.delete(country.key);
      field.value = text;
      save();
      render();
      const next = flagOrder.slice(i + 1).concat(flagOrder.slice(0, i))
        .find(c => flagFilter === 'answered' ? guesses.has(c.key) : !guesses.has(c.key));
      if (next) flagGrid.children[flagOrder.indexOf(next)].querySelector('input').focus();
    });
    clearButton.addEventListener('click', () => {
      if (results) return;
      guesses.delete(country.key);
      field.value = '';
      save();
      render();
      if (!row.hidden) field.focus();
    });
    flagGrid.append(row);
  }
}

function renderFlags() {
  for (const button of flagBoard.querySelectorAll('[data-flag-filter]')) {
    const filter = button.dataset.flagFilter;
    const count = filter === 'all' ? countries.length :
      filter === 'answered' ? guesses.size : countries.length - guesses.size;
    button.textContent = `${t(`flags${filter[0].toUpperCase()}${filter.slice(1)}`)} (${count})`;
    button.setAttribute('aria-pressed', String(flagFilter === filter));
  }
  for (const [i, country] of flagOrder.entries()) {
    const row = flagGrid.children[i];
    const saved = guesses.get(country.key) || '';
    const result = results?.get(country.key);
    row.hidden = flagFilter === 'answered' ? !saved : flagFilter === 'unanswered' ? !!saved : false;
    row.className = `flag-card ${results ? result || 'missed' : saved ? 'named' : ''}`;
    const field = row.querySelector('input');
    if (results || field.dataset.saved !== saved) {
      field.value = saved;
      field.dataset.saved = saved;
    }
    field.disabled = !!results;
    row.querySelector('.flag-card-actions').hidden = !!results;
    row.querySelector('.flag-state').textContent = results ?
      `${t(result === 'correct' ? 'correct' : result === 'wrong' ? 'wrong' : 'notNamed')} · ${country.display}` :
      t(saved ? 'flagsAnswered' : 'notNamed');
  }
}

for (const button of flagBoard.querySelectorAll('[data-flag-filter]')) {
  button.addEventListener('click', () => {
    flagFilter = button.dataset.flagFilter;
    renderFlags();
    flagBoard.scrollTop = 0;
  });
}

function updateLabelSize() {
  labelLayer.selectAll('text')
    .attr('font-size', 11 / zoomK)
    .attr('stroke-width', 3 / zoomK);
  capitalLayer.selectAll('circle').attr('r', 5 / zoomK).attr('stroke-width', 2 / zoomK);
}

export function showChallenge(subject, onSelection = null) {
  cardMode = false;
  learningMode = false;
  challengeSubject = subject;
  challengeSelection = onSelection;
  results = null;
  load();
  cardCountry = null;
  selected = null;
  form.hidden = true;
  tooltip.hidden = true;
  challengeSelection?.(null, '', false);
  flagBoard.hidden = subject !== 'flags';
  document.body.classList.toggle('flags-mode', subject === 'flags');
  if (subject === 'flags') {
    buildFlags();
    flagBoard.scrollTop = 0;
  }
  layout();
}

export function showCard(country, learning = false, capitalMarkers = true) {
  cardMode = true;
  learningMode = learning;
  cardCapitalMarkers = capitalMarkers;
  cardCountry = country;
  selected = country?.key || null;
  focusOnSettle = true;
  form.hidden = true;
  tooltip.hidden = true;
  evaluateBtn.hidden = true;
  evaluateInlineBtn.hidden = true;
  resetBtn.hidden = true;
  restartBtn.hidden = true;
  render();
  requestAnimationFrame(() => focusSelected(true));
}

function select(key, focus = false) {
  selected = key;
  focusOnSettle = focus;
  if (challengeSelection) {
    form.hidden = true;
    challengeSelection(key ? byKey.get(key) : null, guesses.get(key) || '', !!results);
    if (key) requestAnimationFrame(() => focus ? focusSelected() : keepSelectedVisible());
  } else if (key) {
    form.hidden = false;
    input.value = guesses.get(key) || '';
    input.focus();
    input.select();
    requestAnimationFrame(() => focus ? focusSelected() : keepSelectedVisible());
  } else {
    form.hidden = true;
  }
  updateClearButton();
  render();
}

function updateClearButton() {
  document.getElementById('clear').hidden = !input.value || form.hidden || !!results;
}

function commit(text) {
  if (!selected) return;
  const t = text.trim();
  if (t) guesses.set(selected, t); else guesses.delete(selected);
  save();
  select(t ? nearestUnnamed(selected) : null, true);
}

export function saveChallengeAnswer(text) {
  if (results) return;
  commit(text);
}

export function clearChallengeAnswer() {
  if (!selected || results) return;
  guesses.delete(selected);
  save();
  select(selected);
}

function nearestUnnamed(key) {
  const [x, y] = byKey.get(key).anchor;
  let best = null, bestD = Infinity;
  for (const c of countries) {
    if (c.key === key || guesses.has(c.key)) continue;
    const d = (c.anchor[0] - x) ** 2 + (c.anchor[1] - y) ** 2;
    if (d < bestD) { bestD = d; best = c.key; }
  }
  return best;
}

function evaluate() {
  select(null);
  results = new Map();
  for (const [key, guess] of guesses) {
    const valid = challengeSubject === 'capitals' ? allCapitalsAreCorrect(byKey.get(key), guess, countries) :
      isCorrect(byKey.get(key), guess);
    results.set(key, valid ? 'correct' : 'wrong');
  }
  render();
  showResult();
}

function showResult() {
  const total = countries.length;
  const correct = [...results.values()].filter(v => v === 'correct').length;
  const wrong = results.size - correct;
  const thresholds = [1, 10, 40, 100, 180];
  const verdicts = t('verdicts');
  document.getElementById('verdict').textContent = verdicts[thresholds.filter(n => correct >= n).length];
  document.getElementById('score-correct').textContent = correct;
  document.getElementById('score-outof').textContent = t('outOf', { total });
  document.getElementById('stat-correct').textContent = correct;
  document.getElementById('stat-wrong').textContent = wrong;
  document.getElementById('stat-missed').textContent = total - results.size;
  document.getElementById('accuracy').textContent = t('accuracy', { pct: Math.round(100 * correct / results.size) });
  resultDialog.querySelector('[value="map"]').textContent = t(challengeSubject === 'flags' ? 'showFlags' : 'showMap');
  resultDialog.querySelector('[data-i18n="explore"]').hidden = challengeSubject === 'flags';
  const bar = document.getElementById('score-bar');
  bar.style.width = '0';
  resultDialog.showModal();
  requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = (100 * correct / total) + '%'; }));
}

function reset() {
  results = null;
  guesses = new Map();
  save();
  input.value = '';
  tooltip.hidden = true;
  if (challengeSubject === 'flags') {
    buildFlags();
    flagBoard.scrollTop = 0;
  }
  select(null);
}

function showTooltip(event, d) {
  if (cardMode || (!results && challengeSubject !== 'capitals')) { tooltip.hidden = true; return; }
  const guess = guesses.get(d.key);
  const status = results?.get(d.key);
  let html = `<b>${escapeHtml(d.display)}</b>`;
  if (results && challengeSubject === 'capitals') html += ` — ${escapeHtml(byKey.get(d.key).capitalDisplay.join(' / '))}`;
  if (status === 'wrong') html += ` — ${escapeHtml(t('youWrote', { guess }))}`;
  else if (results && !guess) html += ` — ${t('notNamed')}`;
  tooltip.innerHTML = html;
  tooltip.hidden = false;
  const r = tooltip.getBoundingClientRect();
  const x = Math.min(event.clientX + 12, window.innerWidth - r.width - 8);
  const y = event.clientY + 12 + r.height > window.innerHeight - 8 ? event.clientY - r.height - 12 : event.clientY + 12;
  tooltip.style.left = Math.max(8, x) + 'px';
  tooltip.style.top = y + 'px';
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Natural Earth draws Crimea as part of Russia; move it to Ukraine and dissolve the shared border.
function assignCrimeaToUkraine(world, features) {
  const geoms = world.objects.countries.geometries;
  const ru = geoms.find(g => g.properties.name === 'Russia');
  const ua = geoms.find(g => g.properties.name === 'Ukraine');
  if (!ru || !ua || ru.type !== 'MultiPolygon') return;

  const isCrimea = arcs => {
    const [lon, lat] = d3.geoCentroid(topojson.feature(world, { type: 'Polygon', arcs }));
    return lon > 32 && lon < 37 && lat > 44 && lat < 46.5;
  };
  const crimea = ru.arcs.filter(isCrimea);
  if (!crimea.length) return;

  const rest = ru.arcs.filter(a => !isCrimea(a));
  const ruFeature = features.find(f => f.properties.name === 'Russia');
  const uaFeature = features.find(f => f.properties.name === 'Ukraine');
  ruFeature.geometry = topojson.feature(world, { type: 'MultiPolygon', arcs: rest }).geometry;
  uaFeature.geometry = topojson.merge(world, [ua, ...crimea.map(arcs => ({ type: 'Polygon', arcs }))]);
}

// Merges each MERGES region into its state (dissolving the shared border) and drops it from the map.
function applyMerges(world, features) {
  const geoms = world.objects.countries.geometries;
  for (const [from, to] of MERGES) {
    const a = geoms.find(g => g.properties.name === from);
    const b = geoms.find(g => g.properties.name === to);
    const i = features.findIndex(f => f.properties.name === from);
    if (!a || !b || i < 0) continue;
    features.find(f => f.properties.name === to).geometry = topojson.merge(world, [a, b]);
    features.splice(i, 1);
  }
}

function tuvaluFeature() {
  const r = 0.05;
  const coordinates = TUVALU_ATOLLS.map(([lon, lat]) => {
    const ring = d3.range(6).map(i => [lon + r * Math.cos(i * Math.PI / 3), lat + r * Math.sin(i * Math.PI / 3)]);
    ring.push(ring[0]);
    // d3 expects clockwise exterior rings; otherwise the polygon would cover the rest of the globe.
    if (d3.geoArea({ type: 'Polygon', coordinates: [ring] }) > 2 * Math.PI) ring.reverse();
    return [ring];
  });
  return { type: 'Feature', id: '798', properties: { name: 'Tuvalu' }, geometry: { type: 'MultiPolygon', coordinates } };
}

// Fits the map to the screen. In portrait, the initial view is zoomed so the map fills the available height.
// The svg has no viewBox, so its units are CSS pixels and a height change (e.g. the on-screen keyboard
// shrinking the page) never rescales the map.
function layout() {
  updateHeaderHeight();
  const W = svg.node().clientWidth, H = svg.node().clientHeight;
  const top = Math.max(0, header.getBoundingClientRect().bottom - svg.node().getBoundingClientRect().top);
  const bottom = footer.offsetHeight + 4;

  projection = d3.geoNaturalEarth1().fitExtent([[8, top + 8], [W - 8, H - bottom]], { type: 'Sphere' });
  const path = d3.geoPath(projection);
  const [[x0, y0], [x1, y1]] = path.bounds({ type: 'Sphere' });

  countryLayer.selectAll('path').attr('d', path);
  const gap = (x1 - x0) * 0.03;
  for (const c of countries) {
    const part = mainPart(c.feature);
    c.anchor = path.centroid(part);
    c.box = countryBox(c.feature, part, path, gap);
    const box = countryBox(c.feature, capitalPart(c), path, gap);
    const points = c.capitalPoints.map(projection);
    c.cardBox = [
      [Math.min(box[0][0], ...points.map(p => p[0])), Math.min(box[0][1], ...points.map(p => p[1]))],
      [Math.max(box[1][0], ...points.map(p => p[0])), Math.max(box[1][1], ...points.map(p => p[1]))],
    ];
  }

  const availH = H - top - bottom;
  const k = H > W ? Math.max(1, (availH - 16) / (y1 - y0)) : 1;
  homeTransform = d3.zoomIdentity
    .translate(W / 2, top + availH / 2)
    .scale(k)
    .translate(-(x0 + x1) / 2, -(y0 + y1) / 2);

  // Extra slack beyond the map edges so a country near an edge can still be moved clear of the header,
  // the name field or the on-screen keyboard.
  const slack = Math.max(120, H * 0.4);
  zoom
    .extent(() => [[0, 0], [svg.node().clientWidth, svg.node().clientHeight]])
    .scaleExtent([1, MAX_ZOOM])
    .translateExtent([[x0 - 40, y0 - top - slack], [x1 + 40, y1 + bottom + slack]]);
  svg.call(zoom.transform, homeTransform);
  render();
  if (cardMode) requestAnimationFrame(() => focusSelected(true));
}

function updateHeaderHeight() {
  document.documentElement.style.setProperty('--header-h', header.offsetHeight + 'px');
}

// Area of the map (in map coordinates) not covered by the header, name field or on-screen keyboard.
function visibleRect() {
  const vv = window.visualViewport;
  const s = svg.node().getBoundingClientRect();
  const margin = window.innerWidth <= 640 ? 16 : 30;
  const obstacle = cardMode || challengeSelection ? document.getElementById('study-card') : form;
  const f = obstacle.getBoundingClientRect();
  const formOnTop = !obstacle.hidden && (cardMode || challengeSelection ? window.innerWidth <= 640 : f.top < window.innerHeight / 2);
  const top = Math.max(s.top, header.getBoundingClientRect().bottom, formOnTop ? f.bottom : -Infinity);
  const bottom = Math.min(
    s.bottom,
    !obstacle.hidden && !formOnTop ? f.top : Infinity,
    vv ? vv.offsetTop + vv.height : Infinity,
  );
  return {
    x0: margin,
    x1: s.width - margin,
    y0: top - s.top + margin,
    y1: bottom - s.top - margin,
  };
}

// Pans the map (keeping the zoom) so the selected country isn't hidden behind the header, name field
// or on-screen keyboard. The whole country is brought into view when it fits, otherwise its label point.
function keepSelectedVisible() {
  if (!selected) return;
  const c = byKey.get(selected);
  const t = d3.zoomTransform(svg.node());
  const r = visibleRect();
  if (r.x1 <= r.x0 || r.y1 <= r.y0) return;
  const box = cardMode || challengeSubject === 'capitals' ? c.cardBox : c.box;
  let [[sx0, sy0], [sx1, sy1]] = [t.apply(box[0]), t.apply(box[1])];
  if (sx1 - sx0 > r.x1 - r.x0 || sy1 - sy0 > r.y1 - r.y0) {
    [sx0, sy0] = [sx1, sy1] = t.apply(cardMode || challengeSubject === 'capitals' ? projection(c.capitalPoints[0]) : c.anchor);
  }
  const dx = sx0 < r.x0 ? r.x0 - sx0 : sx1 > r.x1 ? r.x1 - sx1 : 0;
  const dy = sy0 < r.y0 ? r.y0 - sy0 : sy1 > r.y1 ? r.y1 - sy1 : 0;
  if (dx || dy) svg.transition().duration(250).call(zoom.translateBy, dx / t.k, dy / t.k);
}

// After jumping to the next country: re-zoom if it doesn't fit or would be tiny at the current zoom,
// leaving plenty of surrounding map visible, and center the whole country in the free screen area.
function focusSelected(force = false) {
  if (!selected) return;
  const c = byKey.get(selected);
  const t = d3.zoomTransform(svg.node());
  const r = visibleRect();
  const vw = r.x1 - r.x0, vh = r.y1 - r.y0;
  if (vw <= 0 || vh <= 0) return;
  const [[bx0, by0], [bx1, by1]] = cardMode || challengeSubject === 'capitals' ? c.cardBox : c.box;
  const fill = Math.min(vw / Math.max(bx1 - bx0, 1e-3), vh / Math.max(by1 - by0, 1e-3));
  const ideal = Math.max(1, Math.min(
    fill * (cardMode ? 0.65 : 0.3),
    cardMode ? MAX_CARD_FOCUS_ZOOM : MAX_ZOOM,
  ));
  const largeEnough = cardMode || Math.max(bx1 - bx0, by1 - by0) * t.k >= 32;
  const keepZoom = !force && largeEnough && t.k <= fill * 0.8 && t.k >= ideal / 3;
  if (keepZoom) {
    const [[sx0, sy0], [sx1, sy1]] = [t.apply([bx0, by0]), t.apply([bx1, by1])];
    if (sx0 >= r.x0 && sx1 <= r.x1 && sy0 >= r.y0 && sy1 <= r.y1) return;
  }
  const k = keepZoom ? t.k : ideal;

  const W = svg.node().clientWidth, H = svg.node().clientHeight;
  const target = zoom.constrain()(
    d3.zoomIdentity
      .translate((r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2)
      .scale(k)
      .translate(-(bx0 + bx1) / 2, -(by0 + by1) / 2),
    [[0, 0], [W, H]],
    zoom.translateExtent(),
  );
  svg.transition().duration(600).call(zoom.transform, target);
}

export async function init() {
  if (typeof d3 === 'undefined' || typeof topojson === 'undefined') throw new Error('Map libraries could not be loaded');
  svg = d3.select('#map');
  viewport = svg.append('g');
  countryLayer = viewport.append('g');
  labelLayer = viewport.append('g');
  capitalLayer = viewport.append('g');
  homeTransform = d3.zoomIdentity;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let world, info;
  try {
    [world, info] = await Promise.all([
      d3.json(MAP_URL, { signal: controller.signal }),
      d3.json('./countries.json?version=11', { signal: controller.signal }),
    ]);
  } finally {
    controller.abort();
    clearTimeout(timer);
  }
  const features = topojson.feature(world, world.objects.countries).features;
  assignCrimeaToUkraine(world, features);
  applyMerges(world, features);
  if (!features.some(f => f.properties.name === 'Tuvalu')) features.push(tuvaluFeature());

  for (const f of features) {
    const name = f.properties.name;
    if (EXCLUDED.has(name)) continue;
    const { display, names } = namesFor(name);
    f.key = name;
    f.display = display;
    const metadata = info[name === 'Kosovo' ? 'XK' : f.id];
    if (!metadata) throw new Error(`Missing country information: ${name}`);
    const localized = metadata.capitals.map(capital => capitalNames(capital, LANG));
    countries.push({
      key: name, display, names, feature: f, anchor: [0, 0], ...metadata,
      center: d3.geoCentroid(mainPart(f)),
      capitalDisplay: localized.map(names => names[0]),
      capitalGroups: capitalAnswerGroups(metadata.capitals),
      capitalNames: [...new Set([...metadata.capitalNames, ...localized.flat()])],
    });
  }
  byKey = new Map(countries.map(c => [c.key, c]));

  countryLayer.selectAll('path')
    .data(features)
    .join('path')
    .attr('class', d => EXCLUDED.has(d.properties.name) ? 'country inert' : 'country quiz')
    .filter(d => !EXCLUDED.has(d.properties.name))
    .on('click', (event, d) => {
      event.stopPropagation();
      if (cardMode) return;
      if (results && !challengeSelection) showTooltip(event, d);
      else select(d.key);
    })
    .on('pointermove', (event, d) => { if (event.pointerType === 'mouse') showTooltip(event, d); })
    .on('pointerleave', event => { if (event.pointerType === 'mouse') tooltip.hidden = true; });

  zoom = d3.zoom()
    .clickDistance(6)
    // Plain interpolation: d3's default zooms out mid-flight on long pans, which sticks if a new jump interrupts it.
    .interpolate(d3.interpolate)
    .on('zoom', ({ transform, sourceEvent }) => {
      if (sourceEvent) focusOnSettle = false;
      viewport.attr('transform', transform);
      if (transform.k !== zoomK) { zoomK = transform.k; updateLabelSize(); }
    });
  svg.call(zoom).on('dblclick.zoom', null);
  svg.on('click', () => { tooltip.hidden = true; if (!cardMode) select(null); });

  load();
  layout();

  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    // Height-only changes (the on-screen keyboard or browser toolbar) keep the current view.
    if (window.innerWidth === lastWidth) return;
    lastWidth = window.innerWidth;
    layout();
  });
  new ResizeObserver(updateHeaderHeight).observe(header);

  // The keyboard opening/closing resizes the visible area in several steps; re-check once it settles,
  // otherwise those intermediate updates would cut the jump's zoom animation short.
  let settle = 0;
  const onViewportChange = () => {
    clearTimeout(settle);
    settle = setTimeout(() => (focusOnSettle ? focusSelected : keepSelectedVisible)(), 150);
  };
  window.addEventListener('resize', onViewportChange);
  window.visualViewport?.addEventListener('resize', onViewportChange);
  window.visualViewport?.addEventListener('scroll', onViewportChange);
  new ResizeObserver(onViewportChange).observe(document.getElementById('study-card'));
}

form.addEventListener('submit', e => { e.preventDefault(); commit(input.value); });
document.getElementById('clear').addEventListener('click', clearChallengeAnswer);
input.addEventListener('input', updateClearButton);
input.addEventListener('keydown', e => { if (e.key === 'Escape') select(null); });
evaluateBtn.addEventListener('click', evaluate);
evaluateInlineBtn.addEventListener('click', evaluate);
resetBtn.addEventListener('click', reset);
restartBtn.addEventListener('click', reset);
document.getElementById('help').addEventListener('click', () => {
  if (!cardMode) select(null);
  document.getElementById('intro-steps').hidden = cardMode || challengeSubject !== 'countries';
  introDialog.querySelector('.lead').textContent = cardMode ? t('cardHelp') :
    challengeSubject === 'countries' ? t('introLead') : t(challengeSubject === 'flags' ? 'flagsHelp' : 'challengeHelp');
  introDialog.querySelector('.note').hidden = cardMode && !learningMode;
  introDialog.querySelector('.note').textContent = cardMode ? t('scheduleHelp') : t('introNote');
  introDialog.showModal();
});
resultDialog.addEventListener('close', () => { if (resultDialog.returnValue === 'again') reset(); });
for (const d of [introDialog, resultDialog]) {
  // Close when clicking the backdrop.
  d.addEventListener('click', e => { if (e.target === d) d.close(); });
}

export function localize() {
  document.documentElement.lang = LANG;
  document.title = t('title');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of document.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = t(el.dataset.i18nPlaceholder);
  for (const el of document.querySelectorAll('[data-i18n-title]')) {
    el.title = t(el.dataset.i18nTitle);
    el.setAttribute('aria-label', el.title);
  }
  document.getElementById('intro-steps').innerHTML = t('introSteps').map(s => `<li><span>${s}</span></li>`).join('');
}
