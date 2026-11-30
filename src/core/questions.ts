// 出题器（纯函数 + 种子 Rng）：听音辨认(3选1) / 四声辨音(4选1) / 拼读对接(1-3 段)。
// clip 一律经 manifest 纯查询解析，缺失即 throw——性质测试遍历全课程保证运行时打不中。
import { clipForLetter, clipForSentence, clipForSyllable, clipForTap, clipForTonedVowel, clipForWord } from '../audio/manifest';
import type { ClipId } from '../audio/manifest';
import { moonOf, picId, splitTone } from '../data/wordbank';
import type { WordEntry } from '../data/wordbank';
import { pickDistractors } from './confusables';
import { ALL_FINALS, ALL_INITIALS, LESSONS } from './curriculum';
import type { Lesson, Station } from './curriculum';
import { letterKey, masteryWeight, stateOf, syllableKey, unitOfKey, weightedPick } from './mastery';
import { parseSyllable, toneMark } from './pinyin';
import type { Syllable, Tone } from './pinyin';
import { shuffle } from './rand';
import type { FactState, Rng } from './types';

export interface ListenPick { kind: 'listen-pick'; clip: string; answer: string; options: string[] }
export interface TonePick { kind: 'tone-pick'; clip: string; base: string; answer: string; options: string[] }
export interface BlendStage { role: 'initial' | 'medial' | 'final'; answer: string; options: string[] }
// 多段对接的判定语义（M4/M5 UI 契约）：逐段选择，任一段选错 = 本题首答错——
// 立即 LessonSession.answer(false, picked=该段的错选单元)，该段原地重试；
// 全部段一次通过才 answer(true)。answer 每题至多一次 false（后续重试仍 false 但不重复计）。
export interface Blend { kind: 'blend'; clip: string; target: Syllable; stages: BlendStage[] }
// ── 词句卫星（二期）──
// 听词选拼音：播整词 → 3 张拼音词卡（1 张同词换一个声调的「变调假词」+ 1 个同卫星别的词）。
export interface WordPick { kind: 'word-pick'; clip: string; answer: string; options: string[] }
// 看拼音选图：显示拼音词（不播音）→ 3 张图（picId）；答对后 UI 播 clip。
export interface PicPick { kind: 'pic-pick'; clip: string; text: string; answer: string; options: string[] }
// 句子点读：不计对错、不进星级分母；taps[i] = 第 i 个音节的人声 clip，null = 轻声无人声
//（UI 降级播整句 clip）。全部音节点过一遍即完成。
export interface ReadAlong {
  kind: 'read-along';
  clip: string;
  syl: string[];
  hz: string;
  taps: (ClipId | null)[];
}
export type Question = ListenPick | TonePick | Blend | WordPick | PicPick | ReadAlong;

/** 拼音词显示形：音节直接相连（课本写法 bàba）。 */
export const wordText = (w: Pick<WordEntry, 'syl'>): string => w.syl.join('');

const TONES: readonly Tone[] = [1, 2, 3, 4];
const LETTER_UNITS = new Set([...ALL_INITIALS, ...ALL_FINALS]);
const MEDIALS = ['i', 'u', 'ü'] as const;

// 掌握度/埋点条目 key：听辨字母 → 'L:*'；带调内容（四声/拼读/带调元音）→ 'S:*'。
export function questionItem(q: Question): string {
  if (q.kind === 'word-pick') return `W:${q.answer}`;
  if (q.kind === 'pic-pick') return `W:${q.text}`;
  if (q.kind === 'read-along') return `R:${q.hz}`; // 不计分，不进 insight（LessonSession 跳过）
  if (q.kind === 'blend') return syllableKey(q.target.text);
  if (q.kind === 'tone-pick') return syllableKey(q.answer);
  return LETTER_UNITS.has(q.answer) ? letterKey(q.answer) : syllableKey(q.answer);
}

// 截至某课（含）已教的声母/韵母——拼读干扰项优先从中取，保证不越进度、不跨类。
export function taughtUpTo(lessonId: number): { initials: string[]; finals: string[] } {
  const initials: string[] = [];
  const finals: string[] = [];
  for (const l of LESSONS) {
    if (l.id > lessonId) break;
    for (const u of l.newLetters) (ALL_INITIALS.includes(u) ? initials : finals).push(u);
  }
  return { initials, finals };
}

function listenLetter(unit: string, pool: readonly string[], rng: Rng): ListenPick {
  const options = shuffle([unit, ...pickDistractors(unit, pool, rng)], rng);
  return { kind: 'listen-pick', clip: clipForLetter(unit), answer: unit, options };
}

// 四声辨音：选项 = 该底座的 4 个带调形（裸元音经 clipForSyllable 自动路由 tv-*）。
function toneQuiz(base: string, tone: Tone, rng: Rng): TonePick {
  const answer = toneMark(base, tone);
  const options = shuffle(TONES.map((t) => toneMark(base, t)), rng);
  return { kind: 'tone-pick', clip: clipForSyllable(parseSyllable(answer)), base, answer, options };
}

// 拼读对接：声母段（易混声母干扰）→ 介母段（三拼，i/u/ü 全摆）→ 韵母段（易混韵母干扰）。
// 零声母音节（如 èr）只有韵母段——1 段也是合法对接。
function blendQuestion(text: string, lessonId: number, rng: Rng): Blend {
  const target = parseSyllable(text);
  const taught = taughtUpTo(lessonId);
  const stages: BlendStage[] = [];
  if (target.initial !== '') {
    const options = shuffle(
      [target.initial, ...pickDistractors(target.initial, taught.initials, rng, 2, ALL_INITIALS)],
      rng,
    );
    stages.push({ role: 'initial', answer: target.initial, options });
  }
  if (target.medial !== undefined) {
    stages.push({ role: 'medial', answer: target.medial, options: shuffle([...MEDIALS], rng) });
  }
  const options = shuffle(
    [target.final, ...pickDistractors(target.final, taught.finals, rng, 2, ALL_FINALS)],
    rng,
  );
  stages.push({ role: 'final', answer: target.final, options });
  return { kind: 'blend', clip: clipForSyllable(target), target, stages };
}

// L1-2 练3 替代题：带调元音混合认读（听 ǎ → 从同元音他调 + 邻元音带调形里选，3 项）。
function tonedVowelQuiz(vowel: string, tone: Tone, vowels: readonly string[], rng: Rng): ListenPick {
  const answer = toneMark(vowel, tone);
  const otherTones = TONES.filter((t) => t !== tone);
  const sameVowel = toneMark(vowel, otherTones[Math.floor(rng() * otherTones.length)]);
  const neighbors = vowels.filter((v) => v !== vowel);
  const neighbor = toneMark(
    neighbors[Math.floor(rng() * neighbors.length)],
    TONES[Math.floor(rng() * TONES.length)],
  );
  return {
    kind: 'listen-pick',
    clip: clipForTonedVowel(vowel, tone),
    answer,
    options: shuffle([answer, sameVowel, neighbor], rng),
  };
}

// 练1 = 每个新字母 ×2；练2 = 每个声调底座 × 4 声；练3 = 每个拼读目标 ×1
//（L1-2 无 blends → 每个元音 × 4 声的带调认读）。全部洗牌。
// 练1→练2→练3 的顺序 gating 是 UI（M4）职责，core 不强制——传哪个 practice 就出哪套题。
export function buildPractice(lesson: Lesson, practice: 1 | 2 | 3, rng: Rng): Question[] {
  if (practice === 1) {
    const qs = lesson.newLetters.flatMap((u) => [
      listenLetter(u, lesson.newLetters, rng),
      listenLetter(u, lesson.newLetters, rng),
    ]);
    return shuffle(qs, rng);
  }
  if (practice === 2) {
    return shuffle(lesson.toneSets.flatMap((b) => TONES.map((t) => toneQuiz(b, t, rng))), rng);
  }
  if (lesson.blends.length === 0) {
    return shuffle(
      lesson.toneSets.flatMap((v) => TONES.map((t) => tonedVowelQuiz(v, t, lesson.toneSets, rng))),
      rng,
    );
  }
  return shuffle(lesson.blends.map((b) => blendQuestion(b, lesson.id, rng)), rng);
}

const pickN = <T>(arr: readonly T[], n: number, rng: Rng): T[] => shuffle([...arr], rng).slice(0, n);

// 空间站复习：3 听辨 + 3 四声 + 4 拼读，全部取自所覆盖课程（干扰池同源）。
export function buildStation(station: Station, rng: Rng): Question[] {
  const lessons = station.coversLessons.map((id) => LESSONS[id - 1]);
  const letters = lessons.flatMap((l) => l.newLetters);
  const toneBases = lessons.flatMap((l) => l.toneSets);
  const blends = lessons.flatMap((l) => l.blends.map((b) => ({ text: b, lessonId: l.id })));
  const qs: Question[] = [
    ...pickN(letters, 3, rng).map((u) => listenLetter(u, letters, rng)),
    ...pickN(toneBases, 3, rng).map((b) => toneQuiz(b, TONES[Math.floor(rng() * TONES.length)], rng)),
    ...pickN(blends, 4, rng).map((b) => blendQuestion(b.text, b.lessonId, rng)),
  ];
  return shuffle(qs, rng);
}

// ── 自由练习单题（掌握度加权抽样；pool 为 'L:*'/'S:*' key，见 progression 的池函数）──
// exclude = 刚答过的条目（App 的 advanceFree 传入）：pool ≥2 时过滤，杜绝连续同题
//（最小雷达池 12 项时裸抽约 7%/题 撞同题，孩子会注意到）；pool 只剩 1 项不过滤。
// 干扰项池仍用全 pool——排除只作用于「这题考谁」，不影响选项分布。

function pickItem(
  pool: readonly string[],
  states: Record<string, FactState>,
  rng: Rng,
  exclude?: string,
): string {
  const candidates =
    exclude !== undefined && pool.length > 1 ? pool.filter((k) => k !== exclude) : pool;
  return weightedPick(candidates, (k) => masteryWeight(stateOf(states, k)), rng);
}

export function buildRadarQuestion(
  pool: readonly string[],
  states: Record<string, FactState>,
  rng: Rng,
  exclude?: string,
): ListenPick {
  const key = pickItem(pool, states, rng, exclude);
  return listenLetter(unitOfKey(key), pool.map(unitOfKey), rng);
}

const BLEND_LESSON = new Map<string, number>(
  LESSONS.flatMap((l) => l.blends.map((b) => [b, l.id] as const)),
);

export function buildLaunchpadQuestion(
  pool: readonly string[],
  states: Record<string, FactState>,
  rng: Rng,
  exclude?: string,
): Blend {
  const key = pickItem(pool, states, rng, exclude);
  const text = unitOfKey(key);
  return blendQuestion(text, BLEND_LESSON.get(text) ?? LESSONS[LESSONS.length - 1].id, rng);
}

// ── 词句卫星出题 ──

// 「变调假词」：把词里一个带调音节换成另一个声调（轻声音节不动），且不与卫星内真词重形。
function toneVariant(w: WordEntry, taken: ReadonlySet<string>, rng: Rng): string | null {
  const slots = w.syl.map((s, i) => [s, i] as const).filter(([s]) => splitTone(s).tone !== 0);
  for (const [syl, i] of shuffle([...slots], rng)) {
    const { base, tone } = splitTone(syl);
    for (const t of shuffle(TONES.filter((x) => x !== tone), rng)) {
      const alt = w.syl.map((x, j) => (j === i ? toneMark(base, t) : x)).join('');
      if (!taken.has(alt)) return alt;
    }
  }
  return null;
}

// 整词 TTS 的「实际读音」：三声连读，前一个三声读成二声（shuǐguǒ 实读 shuíguǒ）。
// 课本按原调标注，但假词绝不能恰好等于实际读音——否则听到的就是干扰项。
function spokenForm(w: WordEntry): string {
  const t = w.syl.map(splitTone);
  return w.syl.map((s, i) => (t[i].tone === 3 && t[i + 1]?.tone === 3 ? toneMark(t[i].base, 2) : s)).join('');
}

function wordPick(w: WordEntry, pool: readonly WordEntry[], rng: Rng): WordPick {
  const answer = wordText(w);
  const real = new Set([...pool.map(wordText), spokenForm(w)]);
  const others = shuffle(pool.filter((x) => x !== w), rng).map(wordText);
  const variant = toneVariant(w, real, rng);
  const distractors = variant ? [variant, others[0]] : others.slice(0, 2);
  return { kind: 'word-pick', clip: clipForWord(w), answer, options: shuffle([answer, ...distractors], rng) };
}

function picPick(w: WordEntry, pool: readonly WordEntry[], rng: Rng): PicPick {
  const answer = picId(w);
  const others = shuffle(pool.filter((x) => x !== w && x.pic), rng).slice(0, 2).map(picId);
  return {
    kind: 'pic-pick', clip: clipForWord(w), text: wordText(w), answer,
    options: shuffle([answer, ...others], rng),
  };
}

// 卫星一局：3 看拼音选图 + 3 听词选拼音（尽量不同词）洗牌，末尾 2 句点读（「读给小伙伴听」收尾）。
export function buildMoon(lessonId: number, rng: Rng): Question[] {
  const moon = moonOf(lessonId);
  if (!moon) throw new Error(`buildMoon: lesson ${lessonId} has no moon`);
  const withPic = shuffle(moon.words.filter((w) => w.pic), rng);
  const picked = withPic.slice(0, 3);
  const rest = shuffle(moon.words.filter((w) => !picked.includes(w)), rng);
  const listen = [...rest, ...picked].slice(0, 3);
  const scored: Question[] = [
    ...picked.map((w) => picPick(w, moon.words, rng)),
    ...listen.map((w) => wordPick(w, moon.words, rng)),
  ];
  const reads: ReadAlong[] = moon.sentences.map((st, i) => ({
    kind: 'read-along', clip: clipForSentence(lessonId, i), syl: [...st.syl], hz: st.hz,
    taps: st.syl.map(clipForTap),
  }));
  return [...shuffle(scored, rng), ...reads];
}
