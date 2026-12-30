import type { Art, Award } from './season';

// Only catalog artwork crosses the sharing boundary. No free-form strings in SVG.
export function printArt(award: Pick<Award, 'art' | 'reward' | 'label' | 'design' | 'caption'>) {
  const k: Art = award.reward === 'collection' ? 'poster' : award.art;
  const design =
    /^v2[.](plain|pole|orbit)[.](title|poster|badge|print|collection)[.](star|local|dawn|poster)[.](\d{1,3})$/.exec(
      award.design || '',
    );
  const checked = design && design[2] === award.reward && design[3] === k;
  const club = checked ? design[1] : '';
  const brand = club === 'pole' ? 'ПОЛЮС' : club === 'orbit' ? 'ОРБИТА' : 'ПАСПОРТ СЕЗОНА';
  const print = award.reward === 'print';
  const motif = print && checked ? Number(design[4]) : 0;
  const publicName =
    print && checked && ['Полярис', 'Солнцестояние', 'Сияние', 'Импульс'].find((v) => v === award.caption);
  const colors = {
    star: ['#371e7a', '#deff74', '#fffde4', '#9871ff'],
    poster: ['#082f46', '#96ffef', '#fcfbdb', '#8360fa'],
    local: ['#571236', '#ffb790', '#fff1cc', '#f85957'],
    dawn: ['#182359', '#ffe88c', '#fff4ea', '#ee6a87'],
  }[k];
  const palette = [
    ['#082f46', '#96ffef', '#fcfbdb', '#8360fa'],
    ['#44143b', '#ffbd63', '#fff8cf', '#d14166'],
    ['#081e4c', '#b5ff9b', '#f2fff1', '#168cb2'],
    ['#211353', '#d4baff', '#fffbe1', '#fa739c'],
  ];
  const [base, accent, pale, shadow] = print
    ? palette[motif % palette.length]
    : club === 'orbit'
      ? ['#103347', '#5df2cb', '#fffad8', '#085cad']
      : colors;
  const title =
    k === 'star'
      ? ['Главный', 'тусовщик']
      : k === 'local'
        ? ['Свой человек']
        : k === 'dawn'
          ? ['На разогреве']
          : ['Сияние'];
  const assembled = award.reward === 'collection';
  const name = publicName
    ? [publicName]
    : assembled || (award.reward !== 'print' && k !== 'poster' && award.label === title.join(' '))
      ? title
      : [
          award.reward === 'title'
            ? 'Мой титул'
            : award.reward === 'print' || award.reward === 'poster'
              ? 'Моя афиша'
              : 'Мой знак',
        ];
  const caption = name.join(' ');
  const run = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('');
  const spark = (x: number, y: number, r: number, fill = pale) =>
    '<path transform="translate(' +
    x +
    ' ' +
    y +
    ') scale(' +
    r / 20 +
    ')" fill="' +
    fill +
    '" d="M0-20Q2-2 16 0Q2 2 0 20Q-2 2-16 0Q-2-2 0-20Z"/>';
  const fld = run(
    60,
    (i) =>
      '<circle cx="' +
      ((i * 97) % 360) +
      '" cy="' +
      (38 + ((i * 43) % 223)) +
      '" r="' +
      (0.38 + (i % 5) * 0.21) +
      '" opacity=".7" fill="' +
      pale +
      '"/>',
  );
  const ring = run(
    12,
    (i) =>
      '<ellipse cx="180" cy="169" rx="' +
      (116 - i * 2) +
      '" ry="' +
      (85 - i * 4) +
      '" transform="rotate(' +
      (i * 14 - 30) +
      ' 180 169)" stroke="' +
      accent +
      '" opacity="' +
      (0.3 + 0.04 * i) +
      '" fill="none"/>',
  );
  const crest =
    ring +
    '<circle cx="180" cy="169" r="70" fill="url(#moon)"/><path fill="' +
    base +
    '" transform="translate(180 169)" d="M0-64L11-24L42-42L24-11L62 0L24 11L42 42L11 24L0 64L-11 24L-42 42L-24 11L-62 0L-24-11L-42-42L-11-24Z"/>' +
    spark(180, 169, 27) +
    spark(282, 101, 24) +
    spark(66, 210, 15);
  const record =
    '<g transform="rotate(-24 180 165)"><circle cx="180" cy="165" r="106" fill="url(#moon)"/>' +
    run(
      22,
      (i) =>
        '<circle cx="180" cy="165" r="' +
        (42 + i * 2.9) +
        '" stroke="' +
        base +
        '" stroke-width="1.5" opacity=".8" fill="none"/>',
    ) +
    '<circle cx="180" cy="165" r="37" fill="' +
    base +
    '"/>' +
    spark(180, 165, 28) +
    '<path d="M72 142C-50 174 95 201 180 201S420 174 287 142" fill="none" stroke="' +
    pale +
    '" stroke-width="3"/></g>' +
    spark(231, 74, 19) +
    spark(85, 249, 16);
  const aurora = run(
    32,
    (i) =>
      '<path d="M-20 ' +
      (93 + i * 3) +
      ' Q54 ' +
      (200 - i * 5) +
      ' 182 ' +
      (103 + i * 3) +
      'T390 ' +
      (70 + i * 2) +
      '" fill="none" stroke="' +
      (i < 18 ? accent : '#ffa5ef') +
      '" opacity="' +
      (0.12 + 0.019 * i) +
      '" stroke-width="1.55"/>',
  );
  const peak =
    '<circle cx="180" cy="165" r="89" fill="url(#moon)"/>' +
    aurora +
    '<path d="M0 226L38 194L76 205L153 131L193 186L238 153L316 219L360 203V318H0Z" fill="' +
    base +
    '"/><path d="M76 205L153 131L116 199L150 174L118 214L28 248ZM193 186L238 153L216 191L269 220L200 197L137 227Z" fill="url(#moon)"/>' +
    run(
      17,
      (i) =>
        '<path d="M0 ' +
        (256 + i * 3) +
        'L112 ' +
        (195 + i * 5) +
        'L182 ' +
        (235 + i * 3) +
        'L279 ' +
        (208 + i * 4) +
        'L360 ' +
        (250 + i * 4) +
        '" fill="none" stroke="' +
        accent +
        '" opacity="' +
        (0.75 - 0.04 * i) +
        '"/>',
    ) +
    spark(72, 73, 15) +
    spark(281, 137, 24) +
    (assembled
      ? run(
          4,
          (i) => '<path d="M' + 90 * i + ' 44v229" stroke="#fff" opacity=".35"/>' + spark(45 + 90 * i, 267, 10),
        )
      : '');
  return (
    '<svg width="1080" height="1275" class="souvenir" role="img" aria-label="' +
    (brand + ' · ' + caption) +
    '" viewBox="0 0 360 425" xmlns="http://www.w3.org/2000/svg"><defs>' +
    '<radialGradient id="sky"><stop stop-color="' +
    shadow +
    '"/><stop offset="1" stop-color="' +
    base +
    '"/></radialGradient><linearGradient id="moon" x1="0" y1="0" x2=".75" y2="1"><stop stop-color="' +
    pale +
    '"/><stop offset=".55" stop-color="' +
    accent +
    '"/><stop offset="1" stop-color="' +
    shadow +
    '"/></linearGradient></defs><rect width="360" height="425" fill="url(#sky)"/>' +
    fld +
    (print
      ? [peak, record, crest, peak][motif % 4] +
        spark(46 + ((motif * 73) % 269), 66 + ((motif * 17) % 37), 10 + (motif % 7))
      : k === 'star'
        ? crest
        : k === 'local'
          ? record
          : peak) +
    '<rect x="13" y="13" width="334" height="399" rx="10" stroke="' +
    pale +
    '" fill="none" opacity=".32"/><g fill="' +
    pale +
    '" font-family="Arial,sans-serif" font-weight="bold"><text x="26" y="37" font-size="14" letter-spacing="2">' +
    brand +
    '</text><text x="334" y="37" font-size="11" text-anchor="end" letter-spacing="1">NIGHT CONCIERGE</text>' +
    run(
      name.length,
      (i) =>
        '<text x="180" y="' +
        ((name.length === 2 ? 327 : 352) + i * 42) +
        '" text-anchor="middle" font-size="' +
        (name[i].length >= 13 ? 36 : name[i].length > 10 ? 40 : 49) +
        '" letter-spacing="-2">' +
        name[i] +
        '</text>',
    ) +
    '<text x="180" y="397" font-size="11" letter-spacing="3" text-anchor="middle">' +
    (assembled ? 'ПОСТЕР СЕЗОНА' : award.reward === 'print' ? 'АФИША СОБЫТИЯ' : 'КЛУБНАЯ КОЛЛЕКЦИЯ') +
    '</text></g></svg>'
  );
}
