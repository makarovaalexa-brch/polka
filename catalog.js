'use strict';
/* Game rules that live in the code: reader titles, the bingo pool, achievements and quests.
 * The books themselves (catalogue, texts, pictures, case questions, secret words) are NOT here:
 * they live in the Google Drive folder "Bookshelf content" and are loaded through the back end. */

function has(list, x) { return (list || []).indexOf(x) > -1; }

// Reader titles: words read in passed chapters over the last 90 days. One book is about 6 000 words.
let RANKS = [
  { name: 'Новичок', min: 0, bg: '#E9EDF3', ink: '#121826' },
  { name: 'Читатель', min: 10000, bg: '#DCE6FF', ink: '#2D5BE3' },
  { name: 'Книгочей', min: 30000, bg: '#2D5BE3', ink: '#FFFFFF' },
  { name: 'Библиофил', min: 60000, bg: '#1E9E62', ink: '#FFFFFF' },
  { name: 'Книжный червь', min: 100000, bg: '#F0A42C', ink: '#121826' },
  { name: 'Мудрец', min: 150000, bg: '#7A3B5C', ink: '#FFFFFF' },
  { name: 'Легенда', min: 220000, bg: '#121826', ink: '#F0A42C' },
];

/* Bingo. Each finished book stamps one free matching square on the current card.
   A line pays +10 min, a full card +30 min, and then he starts the next card when he wants.
   Card 1 is fixed; later cards draw 16 squares from the pool, only ones some unread book can fill.
   ctx: above (book above his level), above2 (2 years above), newAuthor, sameAuthor, fast (read within a week). */
let BINGO_COLS = 4, BINGO_ROWS = 4; // her card is smaller (useEnglishRules)
let BINGO_POOL = {
  'Рассказ': b => b.genre === 'Рассказ',
  'Повесть': b => b.genre === 'Повесть',
  'Роман': b => b.genre === 'Роман',
  'Сказка': b => b.genre === 'Сказка',
  'Стихи': b => has(b.flags, 'poetry'),
  'Про животных': b => has(b.themes, 'Про животных'),
  'Фантастика': b => has(b.themes, 'Фантастика'),
  'Приключения': b => has(b.themes, 'Приключения'),
  'Волшебство': b => has(b.themes, 'Волшебство'),
  'Про дружбу': b => has(b.themes, 'Дружба'),
  'Про историю': b => has(b.themes, 'История'),
  'Про природу': b => has(b.themes, 'Про природу'),
  'Про войну': b => has(b.themes, 'Война'),
  'Про школу': b => has(b.themes, 'Школа'),
  'Детектив': b => has(b.flags, 'detective'),
  'Смешная книга': b => has(b.themes, 'Юмор'),
  'Про море': b => has(b.themes, 'Море'),
  'Нон-фикшн': b => b.genre === 'Нон-фикшн',
  'Герой — ребёнок': b => has(b.flags, 'kid'),
  'XIX век': b => b.year < 1900,
  'Начало XX века': b => b.year >= 1900 && b.year < 1922,
  'Советская классика': b => b.year >= 1922 && b.year < 1991,
  'Новая книга (после 1991)': b => b.year >= 1991,
  'Старше 150 лет': b => b.year <= new Date().getFullYear() - 150,
  'Короче 3 000 слов': b => b.words < 3000,
  'Больше 20 000 слов': b => b.words > 20000,
  'Больше 50 000 слов': b => b.words > 50000,
  'Есть экранизация': b => has(b.flags, 'film'),
  'Автор жив': b => has(b.flags, 'alive'),
  'Писательница': b => has(b.flags, 'woman'),
  'Выше твоего уровня': (b, c) => c.above,
  'На 2 года выше уровня': (b, c) => c.above2,
  'Новый для тебя автор': (b, c) => c.newAuthor,
  'Ещё одна книга того же автора': (b, c) => c.sameAuthor,
  'Прочитана за неделю': (b, c) => c.fast,
};
let BINGO_FIRST = ['Рассказ', 'Повесть', 'Роман', 'Сказка', 'Про животных', 'Фантастика', 'Приключения', 'Детектив',
  'XIX век', 'Советская классика', 'Про историю', 'Стихи', 'Выше твоего уровня', 'Больше 20 000 слов', 'Есть экранизация', 'Новый для тебя автор'];

/* Achievements: three steps each. value(ctx) gives the current count. */
let ACHIEVEMENTS = [
  ['🕵️', 'Сыщик', c => c.count(b => has(b.flags, 'detective')), [1, 3, 5], ['детектив', 'детектива', 'детективов']],
  ['🧚', 'Сказочник', c => c.count(b => b.genre === 'Сказка'), [1, 3, 5], ['сказка', 'сказки', 'сказок']],
  ['🐾', 'Натуралист', c => c.count(b => has(b.themes, 'Про животных') || has(b.themes, 'Про природу')), [1, 3, 5], ['книга про животных', 'книги про животных', 'книг про животных']],
  ['🚀', 'Фантаст', c => c.count(b => has(b.themes, 'Фантастика')), [1, 3, 5], ['фантастика', 'фантастики', 'фантастики']],
  ['🧭', 'Путешественник', c => c.count(b => has(b.themes, 'Приключения')), [1, 3, 5], ['приключение', 'приключения', 'приключений']],
  ['🏛️', 'Историк', c => c.count(b => has(b.themes, 'История') || has(b.themes, 'Война')), [1, 3, 5], ['книга об истории', 'книги об истории', 'книг об истории']],
  ['🪶', 'Поэт', c => c.count(b => has(b.flags, 'poetry')), [1, 3, 5], ['книга в стихах', 'книги в стихах', 'книг в стихах']],
  ['🎩', 'XIX век', c => c.count(b => b.year < 1900), [1, 5, 10], ['книга', 'книги', 'книг']],
  ['🐘', 'Великан', c => c.longest, [10000, 25000, 50000], ['слово в самой длинной книге', 'слова в самой длинной книге', 'слов в самой длинной книге']],
  ['📚', 'Марафон', c => c.month, [3, 5, 8], ['книга за месяц', 'книги за месяц', 'книг за месяц']],
  ['⛰️', 'Покоритель', c => c.above, [1, 3, 5], ['книга выше уровня', 'книги выше уровня', 'книг выше уровня']],
  ['✍️', 'Знаток авторов', c => c.authors, [3, 6, 10], ['автор', 'автора', 'авторов']],
  ['🎯', 'Отличник', c => c.perfect, [5, 20, 50], ['проверка без ошибок', 'проверки без ошибок', 'проверок без ошибок']],
  ['🔤', 'Словарь', c => c.learned, [25, 100, 300], ['слово выучено', 'слова выучено', 'слов выучено']],
  ['⚡', 'Блиц-ас', c => c.blitz, [10, 15, 20], ['верный ответ в раунде', 'верных ответа в раунде', 'верных ответов в раунде']],
  ['🔎', 'Охотник за словами', c => c.secrets, [1, 5, 10], ['тайное слово', 'тайных слова', 'тайных слов']],
  ['💬', 'Почемучка', c => c.questions, [10, 50, 150], ['вопрос', 'вопроса', 'вопросов']],
  ['🖋️', 'Критик', c => c.reviews, [1, 5, 15], ['отзыв', 'отзыва', 'отзывов']],
  ['📅', 'Верный читатель', c => c.days, [10, 50, 150], ['день чтения', 'дня чтения', 'дней чтения']],
  ['🌅', 'Ранняя пташка', c => c.mornings, [3, 10, 30], ['утро с книгой', 'утра с книгой', 'утр с книгой']],
  ['🦉', 'Сова', c => c.evenings, [3, 10, 30], ['вечер с книгой', 'вечера с книгой', 'вечеров с книгой']],
  ['🎲', 'Бинго', c => c.lines, [1, 4, 8], ['линия', 'линии', 'линий']],
  ['🗂️', 'Коллекционер', c => c.cards, [1, 2, 3], ['карточка', 'карточки', 'карточек']],
];

/* Quests. Three daily quests rotate each day (picked from this pool by date), two weekly ones each week.
   p(ctx) = progress, n = goal, r = reward minutes. when(ctx) hides a quest that makes no sense today. */
let DAILY_QUESTS = [
  { id: 'ch', icon: '📖', text: 'Пройди проверку главы', n: 1, r: 1, p: c => c.day.checks },
  { id: 'pg', icon: '📄', text: 'Прочитай 10 страниц', n: 10, r: 1, p: c => c.day.pages },
  { id: 'min', icon: '⏳', text: 'Почитай 15 минут', n: 15, r: 1, p: c => Math.floor(c.day.secs / 60) },
  { id: 'bz', icon: '⚡', text: 'Блиц: 15 верных за раунд', n: 15, r: 1, p: c => c.day.bzBest },
  { id: 'old', icon: '🔁', text: 'Блиц: ответь правильно на 5 слов, которые учишь давно', n: 5, r: 1, p: c => c.day.bzOld },
  { id: 'ask', icon: '💬', text: 'Задай вопрос о книге', n: 1, r: 1, p: c => c.day.asks, when: c => c.ai },
  { id: 'heart', icon: '♡', text: 'Загляни в библиотеку и отметь книгу, которую хочешь прочитать', n: 1, r: 1, p: c => c.day.hearts },
  { id: 'morning', icon: '🌅', text: 'Почитай до 9 утра', n: 1, r: 1, p: c => c.day.morning },
];
let WEEKLY_QUESTS = [
  { id: 'days', icon: '📅', text: 'Читай 5 дней из 7', n: 5, r: 5, p: c => c.week.days },
  { id: 'chw', icon: '📚', text: 'Пройди 3 главы за неделю', n: 3, r: 4, p: c => c.week.checks },
  { id: 'words', icon: '🔤', text: '30 верных ответов в Блице за неделю', n: 30, r: 4, p: c => c.week.bzRight },
  { id: 'review', icon: '🖋️', text: 'Напиши отзыв о прочитанной книге', n: 1, r: 3, p: c => c.week.reviews, when: c => c.unreviewed },
];

/* The English profile (an adult reading short English stories) plays by the same rules with its own
   titles, bingo squares, achievements and quests, in English. Stories are about 1 000 words, so the
   reader titles count a story where his count a book. useEnglishRules() swaps the tables in. */
const RANKS_EN = [
  { name: 'Newcomer', min: 0, bg: '#E9EDF3', ink: '#121826' },
  { name: 'Reader', min: 3000, bg: '#DCE6FF', ink: '#2D5BE3' },
  { name: 'Story lover', min: 8000, bg: '#2D5BE3', ink: '#FFFFFF' },
  { name: 'Book club star', min: 15000, bg: '#1E9E62', ink: '#FFFFFF' },
  { name: 'Bookworm', min: 25000, bg: '#F0A42C', ink: '#121826' },
  { name: 'Literary lady', min: 40000, bg: '#7A3B5C', ink: '#FFFFFF' },
  { name: 'Legend', min: 60000, bg: '#121826', ink: '#F0A42C' },
];
const BINGO_POOL_EN = {
  'Love story': b => has(b.themes, 'Love'),
  'Later in life': b => has(b.themes, 'Later life'),
  'Gossip': b => has(b.themes, 'Gossip'),
  'By the sea': b => has(b.themes, 'Sea'),
  'Letters': b => has(b.themes, 'Letters'),
  'A wedding': b => has(b.themes, 'Wedding'),
  'Music': b => has(b.themes, 'Music'),
  'Food and baking': b => has(b.themes, 'Food'),
  'A secret': b => has(b.themes, 'Secret'),
  'Friendship': b => has(b.themes, 'Friendship'),
  'A Christmas story': b => has(b.themes, 'Christmas'),
  'Warm-up (A2)': b => b.level === 'A2',
  'Step up (A2+)': b => b.level === 'A2+',
  'Your level (B1)': b => b.level === 'B1',
  'A stretch (B1+)': b => ['B1+', 'B2', 'C1'].indexOf(b.level) > -1,
  'Adapted classic': b => has(b.flags, 'classic'),
  'A Christmas classic': b => has(b.flags, 'classic') && has(b.themes, 'Christmas'),
  'Jane Austen': b => b.author === 'austen',
  'Charles Dickens': b => b.author === 'dickens',
  'O. Henry': b => b.author === 'ohenry',
  'A book in chapters': b => (b.chapters || 1) > 1,
  'Written before 1900': b => has(b.flags, 'classic') && b.year < 1900,
  'Over 10,000 words': b => b.words > 10000,
  'Happy ending': b => has(b.flags, 'happy'),
  'Over 1,000 words': b => b.words > 1000,
  'Over 5,000 words': b => b.words > 5000,
  'Read within a week': (b, c) => c.fast,
  'New author for you': (b, c) => c.newAuthor,
  'Same author again': (b, c) => c.sameAuthor,
};
// 3 x 2: the short stories on top (a theme, some gossip, a secret); below, the way into the real classics.
// (She filled the top row on 23 Nov; the bottom row was changed after that, so no filled square moved.)
const BINGO_FIRST_EN = ['Love story', 'Gossip', 'A secret', 'A Christmas classic', 'Jane Austen', 'A book in chapters'];
const ACHIEVEMENTS_EN = [
  ['💌', 'Romantic', c => c.count(b => has(b.themes, 'Love')), [1, 5, 10], ['love story', 'love stories']],
  ['☕', 'Gossip queen', c => c.count(b => has(b.themes, 'Gossip')), [1, 3, 5], ['gossip story', 'gossip stories']],
  ['🕰️', 'Golden years', c => c.count(b => has(b.themes, 'Later life')), [1, 5, 10], ['story about later life', 'stories about later life']],
  ['🌊', 'Seaside', c => c.count(b => has(b.themes, 'Sea')), [1, 3, 5], ['story by the sea', 'stories by the sea']],
  ['💍', 'Wedding bells', c => c.count(b => has(b.themes, 'Wedding')), [1, 3, 5], ['wedding story', 'wedding stories']],
  ['✉️', 'Letter writer', c => c.count(b => has(b.themes, 'Letters')), [1, 3, 5], ['story with letters', 'stories with letters']],
  ['📜', 'Classic', c => c.count(b => has(b.flags, 'classic')), [1, 3, 5], ['adapted classic', 'adapted classics']],
  ['🐘', 'Long read', c => c.longest, [1000, 3000, 10000], ['word in the longest story', 'words in the longest story']],
  ['📚', 'Marathon', c => c.month, [3, 5, 8], ['story in a month', 'stories in a month']],
  ['⛰️', 'Climber', c => c.count(b => ['B1', 'B1+', 'B2', 'C1'].indexOf(b.level) > -1), [1, 3, 5], ['B1 story', 'B1 stories']],
  ['✍️', 'Author fan', c => c.authors, [3, 6, 10], ['author', 'authors']],
  ['🎯', 'Top marks', c => c.perfect, [5, 20, 50], ['check with no mistakes', 'checks with no mistakes']],
  ['🔤', 'Vocabulary', c => c.learned, [25, 100, 300], ['word learned', 'words learned']],
  ['⚡', 'Blitz ace', c => c.blitz, [10, 15, 20], ['right answer in a round', 'right answers in a round']],
  ['🖋️', 'Critic', c => c.reviews, [1, 5, 15], ['review', 'reviews']],
  ['📅', 'Faithful reader', c => c.days, [10, 50, 150], ['reading day', 'reading days']],
  ['🌅', 'Early bird', c => c.mornings, [3, 10, 30], ['morning with a story', 'mornings with a story']],
  ['🦉', 'Night owl', c => c.evenings, [3, 10, 30], ['evening with a story', 'evenings with a story']],
  ['🎲', 'Bingo', c => c.lines, [1, 4, 8], ['line', 'lines']],
  ['🗂️', 'Collector', c => c.cards, [1, 2, 3], ['card', 'cards']],
  ['💬', 'Chatterbox', c => c.questions, [10, 50, 150], ['message to the AI', 'messages to the AI']],
];
const DAILY_QUESTS_EN = [
  { id: 'ch', icon: '📖', text: 'Pass the questions on a story', n: 1, r: 1, p: c => c.day.checks },
  { id: 'pg', icon: '📄', text: 'Read 10 pages', n: 10, r: 1, p: c => c.day.pages },
  { id: 'min', icon: '⏳', text: 'Read for 15 minutes', n: 15, r: 1, p: c => Math.floor(c.day.secs / 60) },
  { id: 'bz', icon: '⚡', text: 'Blitz: 15 right answers in one round', n: 15, r: 1, p: c => c.day.bzBest },
  { id: 'old', icon: '🔁', text: 'Blitz: get 5 words right that you have been learning for a while', n: 5, r: 1, p: c => c.day.bzOld },
  { id: 'heart', icon: '♡', text: 'Visit the library and mark a story you want to read', n: 1, r: 1, p: c => c.day.hearts },
  { id: 'morning', icon: '🌅', text: 'Read before 9 in the morning', n: 1, r: 1, p: c => c.day.morning },
  { id: 'ask', icon: '💬', text: 'Talk to the AI about a story, in English', n: 1, r: 1, p: c => c.day.asks, when: c => c.ai },
];
const WEEKLY_QUESTS_EN = [
  { id: 'days', icon: '📅', text: 'Read on 5 days out of 7', n: 5, r: 5, p: c => c.week.days },
  { id: 'chw', icon: '📚', text: 'Finish 2 stories this week', n: 2, r: 4, p: c => c.week.checks },
  { id: 'words', icon: '🔤', text: '30 right answers in Blitz this week', n: 30, r: 4, p: c => c.week.bzRight },
  { id: 'review', icon: '🖋️', text: 'Write a review of a story you have read', n: 1, r: 3, p: c => c.week.reviews, when: c => c.unreviewed },
];
function useEnglishRules() {
  if (RANKS === RANKS_EN) return;
  RANKS = RANKS_EN; BINGO_POOL = BINGO_POOL_EN; BINGO_FIRST = BINGO_FIRST_EN; ACHIEVEMENTS = ACHIEVEMENTS_EN;
  BINGO_COLS = 3; BINGO_ROWS = 2;
  DAILY_QUESTS = DAILY_QUESTS_EN; WEEKLY_QUESTS = WEEKLY_QUESTS_EN;
}

/* Мастерская: weekly writing tasks, one per book for now. A task opens when the book is passed up to
   `after` chapters (or finished). He picks one of the gifts; the king's condition comes with it. */
const WRITE_TASKS = [{
  id: 'kur-gift', book: 'kur', after: 8, title: 'Другой подарок', form: 'другая история', trick: 'у волшебства есть условие',
  intro: 'Король снова спрашивает Алёшу, чего он желает. Теперь можно не спешить: выбери подарок. Условие короля придёт вместе с ним.',
  gifts: [
    ['Летать', 'Только ночью — и чтобы никто не видел.'],
    ['Быть сильнее всех', 'Никогда не показывать силу ради похвалы.'],
    ['Становиться невидимым', 'Ничего чужого не трогать.'],
    ['Останавливать время', 'Не больше чем на минуту в день.'],
    ['Оказываться где угодно', 'Каждый вечер возвращаться в пансион до отбоя.'],
    ['Читать чужие мысли', 'Никогда не говорить, что знаешь.'],
    ['Знать, что будет завтра', 'Ничего не менять в том, что увидел.'],
    ['Оживлять рисунки', 'Рисовать только для других, не для себя.'],
  ],
  src: '«Чёрная курица», глава 5',
  passage: ['— Скажи мне, чего ты желаешь? — продолжал король. — Если я в силах, то непременно исполню твоё требование.',
    'Алёша задумался и не знал, чего пожелать… так как ему казалось неучтивым заставить дожидаться короля, то он поспешил с ответом.',
    '— Возьми это семечко, — сказал король. — Пока оно будет у тебя, ты всегда знать будешь урок свой, какой бы тебе ни задали, с тем, однако, условием, чтоб ты ни под каким предлогом никому не сказывал ни одного слова о том, что ты здесь видел или впредь увидишь.'],
  questions: [
    { q: 'Какое условие поставил король Алёше?', key: 'Никому ни под каким предлогом не рассказывать о том, что он видел у подземных жителей.', look: 'Посмотри, что король говорит после слов «с тем, однако, условием».' },
    { q: 'Почему без условия не было бы сказки?' },
    { q: 'Какое условие у твоего подарка — и как его можно нарушить?' },
  ],
  words: ['условие', 'ни под каким предлогом', 'исполнить желание', 'нескромность', 'лишить навсегда', 'похвала', 'совестно', 'не заслуживать',
    'внутренний голос', 'шалун', 'тщетно', 'с трепетом', 'покраснел, потом побледнел', 'однако', 'с тех пор'],
  plan: [
    { t: 'Подарок и условие', from: 'gift' },
    { t: 'Чудо', q: 'Что он сделал с подарком первым делом? Кто удивился?', book: 'Учителя не могли нахвалиться Алёшей.' },
    { t: 'Соблазн', q: 'Почему он нарушил условие?', from: 'a3', book: 'Стал шалуном, загордился и проговорился.' },
    { t: 'Конец', q: 'Что он потерял? Что понял?', book: 'Зёрнышко пропало, Чернушка ушла навсегда.' },
  ],
  minWords: 150, target: [200, 300],
}, {
  /* parts: written part by part, each with its own question, Chekhov's example and words; an editor's notes
     (story and style only) after each part; spelling only at the very end. hidden: true keeps a task from him. */
  id: 'kasht-city', book: 'kasht', after: 7, parts: true,
  title: 'Каштанка в нашем городе', form: 'приключение', trick: 'мир глазами собаки: она не знает, как называются вещи',
  goal: 'Каштанка не знает, как называются вещи. Не называй их — опиши, какими она их видит, слышит и чует.',
  pick: 'Куда она попадёт?', giftLabel: 'Что там есть',
  intro: 'Каштанка снова потерялась — но не в старом Петербурге, а сегодня, в большом городе. Куда она попадёт?',
  world: 'Каштанка — рыжая собака из рассказа Чехова. Сейчас она потерялась в большом современном городе наших дней.',
  // What she could come across there, in ordinary words: how a dog sees and smells it is his to invent.
  gifts: [
    ['Метро', 'эскалатор, турникеты, поезд, тоннель, толпа'],
    ['Торговый центр', 'двери сами открываются, эскалатор, фуд-корт, манекены, фонтан'],
    ['Аэропорт', 'самолёты, лента с чемоданами, рамка на входе, табло'],
    ['Стадион', 'трибуны, болельщики, мяч, огромный экран'],
    ['Парк аттракционов', 'американские горки, колесо обозрения, карусель, сахарная вата'],
    ['Супермаркет', 'тележки, касса со сканером, холодильники, полки с колбасой'],
    ['Вокзал', 'поезда, перрон, объявления по громкой связи, чемоданы на колёсиках'],
    ['Школа', 'звонок, длинные коридоры, столовая, спортзал, перемена'],
  ],
  src: '«Каштанка», главы 4 и 7',
  passage: ['Немного погодя опять вошёл незнакомец и принёс с собой какую-то странную вещь, похожую на ворота и на букву П.',
    'Сани остановились около большого странного дома, похожего на опрокинутый супник.',
    '…выглядывали страшные рожи: лошадиные, рогатые, длинноухие, и какая-то одна толстая, громадная рожа с хвостом вместо носа…'],
  questions: [
    { q: '«Большой странный дом, похожий на опрокинутый супник». Что это на самом деле?', key: 'Цирк.', look: 'Куда хозяин везёт Каштанку выступать в главе 7?' },
    { q: '«Толстая, громадная рожа с хвостом вместо носа» — кто это?', key: 'Слон: хобот Каштанка приняла за хвост.', look: 'У какого зверя вместо носа длинный хобот?' },
    { q: 'Почему Чехов не пишет просто «цирк» и «слон»?' },
  ],
  parts: [
    { t: 'Как она потерялась', q: 'Как Каштанка оказалась одна? Что она чувствует?', ex: 'Молодая рыжая собака… бегала взад и вперёд по тротуару и беспокойно оглядывалась по сторонам.',
      words: ['оглядывалась по сторонам', 'изредка', 'дать себе отчёт'], target: [90, 140],
      talk: ['Где вы были, когда она потерялась: на улице, в магазине, в парке?', 'Что её отвлекло — запах, кошка, громкий звук?', 'Что она сделала первым делом, когда поняла, что хозяина рядом нет?', 'Ты когда-нибудь терялся? Что ты тогда чувствовал?'] },
    { t: 'Странное место', q: 'Что она видит, слышит, чует? Опиши две-три вещи так, как их видит собака, — не называя их.', ex: '…принёс с собой какую-то странную вещь, похожую на ворота и на букву П.',
      words: ['какая-то странная вещь', 'похожий на', 'пахло'], target: [140, 200],
      talk: ['Представь, что ты ростом до колена. Что ты видишь вокруг — ноги, колёса, сумки?', 'Какой там самый громкий звук? На что он похож?', 'Чем там пахнет — вкусно, странно, противно?', 'Что там двигается само? На какое животное это похоже?'] },
    { t: 'Самое страшное — или самое смешное', q: 'Что с ней случилось? Кого или что она испугалась?', ex: 'Ей показалось, что она увидела громадную, плохо освещённую комнату, полную чудовищ.',
      words: ['ничего не понимая', 'с ужасом', 'ей показалось'], target: [60, 100],
      talk: ['Какая вещь там могла показаться собаке чудовищем?', 'Что она сделала: убежала, залаяла, спряталась?', 'А может, случилось что-то смешное — люди смеются, а собака не понимает почему?'] },
    { t: 'Дорога домой', q: 'Как она нашла своих? По запаху, по голосу? Кто помог?', ex: 'Каштанка стала обнюхивать тротуар, надеясь найти хозяина по запаху его следов.',
      words: ['по запаху', 'виляя хвостом', 'радовалась'], target: [90, 140],
      talk: ['Какой запах или звук мог привести её к своим?', 'Кто мог ей помочь? Как она поняла, что это добрый человек?', 'Что сделали хозяин и Каштанка, когда увидели друг друга?'] },
  ],
  minWords: 220, target: [380, 580], reward: 50,
}];

/* «Мои ошибки»: kinds of mistakes in his texts. Each has a one-line rule (shown after an answer, in the
   Разбор and to the parents) and a few more words of the same kind (extra), which join his practice once
   he has learnt one of his own: so the rule carries over to words he has not got wrong yet.
   The keys are the ones the back end's 'deck' step uses. An item: ctx (sentence, ___ for the gap), r (right), w (wrong options). */
const W_PATTERNS = {
  e: { t: 'Э в начале слова', rule: '«Это, этот, эти, этого» пишутся с буквы э.', extra: [
    { ctx: '___ дом самый высокий на нашей улице.', r: 'Этот', w: ['Етот'] },
    { ctx: 'Я ничего не знал об ___.', r: 'этом', w: ['етом'] },
    { ctx: '___ книги лежат на столе.', r: 'Эти', w: ['Ети'] }] },
  shch: { t: 'Щ, а не ш', rule: 'Мягкий долгий звук «щ» пишется буквой щ: обещание, вообще, вещь, ещё.', extra: [
    { ctx: 'У меня есть ___ одна идея.', r: 'ещё', w: ['ешё'] },
    { ctx: 'Мы вышли на большую ___.', r: 'площадь', w: ['плошадь'] },
    { ctx: 'Дети ___ грибы в лесу.', r: 'ищут', w: ['ишут'] }] },
  soft_verb: { t: 'Ь в конце глагола: ты сможешь', rule: 'Когда говоришь «ты», глагол кончается на -шь: сможешь, увидишь, видишь.', extra: [
    { ctx: 'Ты завтра ___ в школу?', r: 'пойдёшь', w: ['пойдёш'] },
    { ctx: 'Что ты сейчас ___?', r: 'делаешь', w: ['делаеш'] },
    { ctx: 'Ты хорошо ___ по-русски.', r: 'читаешь', w: ['читаеш'] }] },
  hard: { t: 'Твёрдый знак: съешь', rule: 'Между приставкой и е, ё, ю, я пишется ъ: съешь, объявить, подъезд.', extra: [
    { ctx: 'Мы встретились у ___.', r: 'подъезда', w: ['подьезда'] },
    { ctx: 'Учитель ещё раз ___ правило.', r: 'объяснил', w: ['обьяснил'] },
    { ctx: 'Машина ___ большую лужу.', r: 'объехала', w: ['обьехала'] }] },
  unstressed: { t: 'Гласная без ударения', rule: 'Найди слово, где эта гласная под ударением: жа́лко — сожалению, ско́рость — ускоряться. Если не получается — запомни.', extra: [
    { ctx: 'Мальчик долго ___ в окно.', r: 'смотрел', w: ['сматрел'] },
    { ctx: 'Он быстро ___ домой.', r: 'бежал', w: ['бижал'] },
    { ctx: 'На небе ярко светило ___.', r: 'солнце', w: ['салнце'] }] },
  tsya: { t: '-ться или -тся', rule: 'Что делать? — с ь: беспокоиться, исправляться. Что делает? Что делают? — без ь: злится, злятся.', extra: [
    { ctx: 'Он очень любит ___ в реке.', r: 'купаться', w: ['купатся'] },
    { ctx: 'Эта дверь плохо ___.', r: 'открывается', w: ['открываеться'] },
    { ctx: 'Пора ___ — мы опаздываем.', r: 'одеваться', w: ['одеватся'] }] },
  words: { t: 'Трудные слова', rule: 'Эти слова не проверишь — их надо запомнить.', extra: [
    { ctx: '___, Мария Ивановна!', r: 'Здравствуйте', w: ['Здраствуйте'] },
    { ctx: 'Мы поднялись по ___.', r: 'лестнице', w: ['леснице'] },
    { ctx: 'Я ___ ответил на вопрос.', r: 'честно', w: ['чесно'] }] },
  soft_mid: { t: 'Ь в середине слова', rule: 'Мягкий знак бывает и в середине: сколько, реальность, только.', extra: [
    { ctx: 'Это ___ начало.', r: 'только', w: ['толко'] },
    { ctx: 'Мне пришло ___.', r: 'письмо', w: ['писмо'] },
    { ctx: 'Я его ___ не видел.', r: 'больше', w: ['болше'] }] },
  calque: { t: 'Как говорят по-русски', rule: 'Так говорят по-английски, а по-русски по-другому. Запоминай русскую фразу целиком: нарушить обещание, время вышло, чья это собака?', extra: [
    { ctx: 'Подумав, он ___ решение.', r: 'принял', w: ['сделал'] },
    { ctx: 'Утром я ___ душ.', r: 'принял', w: ['взял'] },
    { ctx: 'Можно я ___ фотографию?', r: 'сделаю', w: ['возьму'] }] },
  ne_ni: { t: 'Не или ни', rule: '«Не» — просто «нет»: не прав, не мог. «Ни» — в «ни… ни…» и «ни одна душа».', extra: [
    { ctx: 'У меня нет ___ одного карандаша.', r: 'ни', w: ['не'] },
    { ctx: 'Я ___ знаю, где он.', r: 'не', w: ['ни'] },
    { ctx: 'Он не пил ___ чай, ни кофе.', r: 'ни', w: ['не'] }] },
  case: { t: 'Падеж', rule: 'С чем? — со скоростью (творительный). Кому? — ему не поверил (дательный).', extra: [
    { ctx: 'Я гулял в парке с ___.', r: 'собакой', w: ['собака'] },
    { ctx: 'Вечером я позвонил ___.', r: 'маме', w: ['маму'] },
    { ctx: 'Он очень доволен ___.', r: 'подарком', w: ['подарок'] }] },
  agree: { t: 'Слова подходят друг к другу', rule: 'Это была потеря (она), это было слово (оно), он пошёл, они пошли.', extra: [
    { ctx: 'Это ___ моя главная мечта.', r: 'была', w: ['было'] },
    { ctx: 'Вчера весь день ___ дождь.', r: 'шёл', w: ['шла'] },
    { ctx: 'Наша кошка ___ домой.', r: 'вернулась', w: ['вернулся'] }] },
  comma: { t: 'Запятые', rule: 'Перед «что», «чтобы», «но», «потому что» ставь запятую.', extra: [
    { ctx: '___', r: 'Я знаю, что ты прав.', w: ['Я знаю что ты прав.'] },
    { ctx: '___', r: 'Он устал, но шёл дальше.', w: ['Он устал но шёл дальше.'] },
    { ctx: '___', r: 'Мама сказала, чтобы я пришёл.', w: ['Мама сказала чтобы я пришёл.'] }] },
  speech: { t: 'Прямая речь', rule: 'По-русски так: «Спасибо», — ответил он. Кавычки «ёлочки», после них запятая и тире.', extra: [
    { ctx: '___', r: '«Привет», — сказал Петя.', w: ['"Привет," сказал Петя.'] },
    { ctx: '___', r: 'Мама спросила: «Ты поел?»', w: ['Мама спросила "Ты поел?"'] },
    { ctx: '___', r: '«Пойдём», — позвал друг.', w: ['"Пойдём," позвал друг.'] }] },
  caps: { t: 'Большая буква', rule: 'Имена и названия — с большой буквы: Чернушка, Алёша, Лондон.', extra: [
    { ctx: 'Я живу в ___.', r: 'Лондоне', w: ['лондоне'] },
    { ctx: 'Нашу собаку зовут ___.', r: 'Шарик', w: ['шарик'] }] },
  // Phrase patterns from his drafts (Дар, Каштанка), 2026-12-07: where English shows through.
  said: { t: '«…», — сказал он', rule: 'После слов в кавычках сначала глагол, потом кто: «Спасибо», — ответил он. Не «он ответил».', extra: [
    { ctx: '___', r: '«Пошли», — сказала мама.', w: ['«Пошли», — мама сказала.'] },
    { ctx: '___', r: '«Ура!» — закричали дети.', w: ['«Ура!» — дети закричали.'] }] },
  realize: { t: 'Понял или узнал', rule: '«Понял» — дошло самому (realized). «Узнал» — услышал или прочитал новость (found out).', extra: [
    { ctx: 'Я прочитал письмо и ___, что он приедет.', r: 'узнал', w: ['понял'] },
    { ctx: 'Я посмотрел на часы и ___, что опоздал.', r: 'понял', w: ['узнал'] }] },
  chto: { t: 'Не теряй «что»', rule: 'В английском «that» можно выбросить, в русском «что» — нельзя: Я знаю, что он прав.', extra: [
    { ctx: '___', r: 'Я думаю, что он придёт.', w: ['Я думаю он придёт.'] },
    { ctx: '___', r: 'Мама сказала, что ужин готов.', w: ['Мама сказала ужин готов.'] }] },
  order: { t: 'Порядок слов', rule: '«Очень» и «только» стоят прямо перед тем, к чему относятся: очень плохо, летать только ночью.', extra: [
    { ctx: 'Мне было ___.', r: 'очень холодно', w: ['холодно очень'] },
    { ctx: '___', r: 'Я ем сладкое только по выходным.', w: ['Я только ем сладкое по выходным.'] }] },
  aspect: { t: 'Один раз или долго', rule: 'Случилось в один миг — увидела, побежала, залаяла, уснула. Длилось или повторялось — видела, бегала, лаяла. «Начала бежать» по-русски — просто «побежала».', extra: [
    { ctx: 'Вдруг кот ___ мышь и прыгнул.', r: 'увидел', w: ['видел'] },
    { ctx: 'Мальчик испугался и ___ домой.', r: 'побежал', w: ['начал бежать'] }] },
  neg: { t: 'Ничего не, никто не', rule: '«Ничего», «никто», «нигде» всегда идут вместе с «не»: ничего не понял, никто не ответил.', extra: [
    { ctx: 'Я ___ слышу.', r: 'ничего не', w: ['ничего'] },
    { ctx: 'В комнате ___ было.', r: 'никого не', w: ['никого'] }] },
  prep: { t: 'В, на, по, среди', rule: 'Маленькие слова запоминай вместе с фразой: во двор, в вагоне, по коридору, среди людей, на лицах, с места на место.', extra: [
    { ctx: 'Кошка вышла ___ двор.', r: 'во', w: ['в'] },
    { ctx: 'Мы долго гуляли ___ парку.', r: 'по', w: ['через'] }] },
  other: { t: 'Другое', rule: '', extra: [] },
};
