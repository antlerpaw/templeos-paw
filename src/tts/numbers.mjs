// Number-to-words expansion for Polish and English, used before G2P
// so digits in input text are spoken instead of dropped.

const PL_ONES = [
  'zero', 'jeden', 'dwa', 'trzy', 'cztery',
  'pięć', 'sześć', 'siedem', 'osiem', 'dziewięć',
];
const PL_TEENS = [
  'dziesięć', 'jedenaście', 'dwanaście', 'trzynaście', 'czternaście',
  'piętnaście', 'szesnaście', 'siedemnaście', 'osiemnaście', 'dziewiętnaście',
];
const PL_TENS = [
  '', '', 'dwadzieścia', 'trzydzieści', 'czterdzieści',
  'pięćdziesiąt', 'sześćdziesiąt', 'siedemdziesiąt', 'osiemdziesiąt', 'dziewięćdziesiąt',
];
const PL_HUNDREDS = [
  '', 'sto', 'dwieście', 'trzysta', 'czterysta',
  'pięćset', 'sześćset', 'siedemset', 'osiemset', 'dziewięćset',
];
// [singular, paucal 2-4, plural] for each scale.
const PL_SCALES = [
  null,
  ['tysiąc', 'tysiące', 'tysięcy'],
  ['milion', 'miliony', 'milionów'],
  ['miliard', 'miliardy', 'miliardów'],
  ['bilion', 'biliony', 'bilionów'],
];

function plScaleForm(group, scaleIndex) {
  const forms = PL_SCALES[scaleIndex];
  if (!forms) return '';
  if (group === 1) return forms[0];
  const last = group % 10;
  const lastTwo = group % 100;
  if (last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14)) return forms[1];
  return forms[2];
}

function plUnder1000(n) {
  const parts = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds > 0) parts.push(PL_HUNDREDS[hundreds]);
  if (rest >= 10 && rest <= 19) {
    parts.push(PL_TEENS[rest - 10]);
  } else {
    const tens = Math.floor(rest / 10);
    const ones = rest % 10;
    if (tens > 0) parts.push(PL_TENS[tens]);
    if (ones > 0) parts.push(PL_ONES[ones]);
  }
  return parts.join(' ');
}

export function numberToWordsPl(value) {
  if (!Number.isFinite(value)) return '';
  if (value < 0) return `minus ${numberToWordsPl(-value)}`;
  const intPart = Math.floor(Math.abs(value));
  const frac = Math.abs(value) - intPart;
  let words;
  if (intPart === 0) {
    words = PL_ONES[0];
  } else {
    const groups = [];
    let rest = intPart;
    while (rest > 0) {
      groups.push(rest % 1000);
      rest = Math.floor(rest / 1000);
    }
    const parts = [];
    for (let i = groups.length - 1; i >= 0; i--) {
      const group = groups[i];
      if (group === 0) continue;
      if (i === 0) {
        parts.push(plUnder1000(group));
      } else if (group === 1) {
        parts.push(plScaleForm(group, i));
      } else {
        parts.push(`${plUnder1000(group)} ${plScaleForm(group, i)}`);
      }
    }
    words = parts.join(' ');
  }
  if (frac > 0) {
    const digits = String(Math.round(frac * 1000)).padStart(3, '0').replace(/0+$/, '');
    const spoken = [...digits].map((d) => PL_ONES[Number(d)]).join(' ');
    words = `${words} przecinek ${spoken}`;
  }
  return words;
}

const EN_ONES = [
  'zero', 'one', 'two', 'three', 'four',
  'five', 'six', 'seven', 'eight', 'nine',
];
const EN_TEENS = [
  'ten', 'eleven', 'twelve', 'thirteen', 'fourteen',
  'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const EN_TENS = [
  '', '', 'twenty', 'thirty', 'forty',
  'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
];
const EN_SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

function enUnder1000(n) {
  const parts = [];
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (hundreds > 0) parts.push(`${EN_ONES[hundreds]} hundred`);
  if (rest >= 10 && rest <= 19) {
    parts.push(EN_TEENS[rest - 10]);
  } else {
    const tens = Math.floor(rest / 10);
    const ones = rest % 10;
    if (tens > 0 && ones > 0) parts.push(`${EN_TENS[tens]}-${EN_ONES[ones]}`);
    else if (tens > 0) parts.push(EN_TENS[tens]);
    else if (ones > 0) parts.push(EN_ONES[ones]);
  }
  return parts.join(' ');
}

export function numberToWordsEn(value) {
  if (!Number.isFinite(value)) return '';
  if (value < 0) return `minus ${numberToWordsEn(-value)}`;
  const intPart = Math.floor(Math.abs(value));
  const frac = Math.abs(value) - intPart;
  let words;
  if (intPart === 0) {
    words = EN_ONES[0];
  } else {
    const groups = [];
    let rest = intPart;
    while (rest > 0) {
      groups.push(rest % 1000);
      rest = Math.floor(rest / 1000);
    }
    const parts = [];
    for (let i = groups.length - 1; i >= 0; i--) {
      if (groups[i] === 0) continue;
      const scale = EN_SCALES[i] ? ` ${EN_SCALES[i]}` : '';
      parts.push(`${enUnder1000(groups[i])}${scale}`);
    }
    words = parts.join(' ');
  }
  if (frac > 0) {
    const digits = String(Math.round(frac * 1000)).padStart(3, '0').replace(/0+$/, '');
    const spoken = [...digits].map((d) => EN_ONES[Number(d)]).join(' ');
    words = `${words} point ${spoken}`;
  }
  return words;
}

export function numberToWords(value, lang = 'pl') {
  return lang === 'en' ? numberToWordsEn(value) : numberToWordsPl(value);
}

export function digitsToWords(digits, lang = 'pl') {
  const ones = lang === 'en' ? EN_ONES : PL_ONES;
  return [...String(digits)]
    .filter((c) => c >= '0' && c <= '9')
    .map((c) => ones[Number(c)])
    .join(' ');
}

const PL_ABBREVIATIONS = {
  'np.': 'na przykład',
  'itd.': 'i tak dalej',
  'itp.': 'i tym podobne',
  'dr': 'doktor',
  'prof.': 'profesor',
  'ul.': 'ulica',
  'godz.': 'godzina',
  'min.': 'minut',
  'zł': 'złotych',
  'kg': 'kilogramów',
  'km': 'kilometrów',
  'cm': 'centymetrów',
  'mm': 'milimetrów',
};

const EN_ABBREVIATIONS = {
  'mr.': 'mister',
  'mrs.': 'missus',
  'dr.': 'doctor',
  'prof.': 'professor',
  'st.': 'street',
  'ave.': 'avenue',
  'etc.': 'et cetera',
  'e.g.': 'for example',
  'i.e.': 'that is',
  'kg': 'kilograms',
  'km': 'kilometers',
};

// Expand digits, percents, decimals and common abbreviations in text.
export function expandNumbers(text, lang = 'pl') {
  let out = String(text);
  const abbreviations = lang === 'en' ? EN_ABBREVIATIONS : PL_ABBREVIATIONS;
  for (const [abbr, expansion] of Object.entries(abbreviations)) {
    const escaped = abbr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![\\p{L}])${escaped}(?![\\p{L}])`, 'giu');
    out = out.replace(re, expansion);
  }
  // Percentages first so the % sign is consumed with its number.
  out = out.replace(/-?\d+(?:[.,]\d+)?\s*%/g, (match) => {
    const numeric = parseFloat(match.replace('%', '').replace(',', '.'));
    const unit = lang === 'en' ? 'percent' : 'procent';
    return `${numberToWords(numeric, lang)} ${unit}`;
  });
  // Decimal numbers (comma in Polish, point in English).
  out = out.replace(/-?\d+[.,]\d+/g, (match) => {
    return numberToWords(parseFloat(match.replace(',', '.')), lang);
  });
  // Plain integers, including grouped thousands like 1 000 / 1,000.
  out = out.replace(/-?\d{1,3}(?:[ ,]\d{3})+|-?\d+/g, (match) => {
    const cleaned = match.replace(/[ ,]/g, '');
    return numberToWords(parseInt(cleaned, 10), lang);
  });
  out = out.replace(/\+/g, lang === 'en' ? ' plus ' : ' plus ');
  out = out.replace(/&/g, lang === 'en' ? ' and ' : ' i ');
  out = out.replace(/@/g, lang === 'en' ? ' at ' : ' małpa ');
  return out;
}
