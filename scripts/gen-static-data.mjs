/**
 * hadith_gems — static data emitter (static-site deployment on Hostless).
 * BismiLLAH — reads data/hadith_gems.db and emits public/data/*.json so the
 * PUBLIC reading experience works on pure static hosting (no server routes):
 *   stats.json, collections.json, books-index.json, daily-pool.json,
 *   ayahs.json, collections/<slug>.json, books/<cid>/<bid>.json,
 *   hadiths/<id>.json, search-index.json
 * Run: node scripts/gen-static-data.mjs   (before `nuxt generate`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DB = path.join(ROOT, 'data', 'hadith_gems.db');
const OUT = path.join(ROOT, 'public', 'data');

// Resilient SQLite access: node:sqlite is unflagged from Node 22.13; on older
// runners fall back to better-sqlite3 (devDependency, native build required).
let db;
try {
  const { DatabaseSync } = await import('node:sqlite');
  db = new DatabaseSync(DB, { readOnly: true });
} catch {
  const mod = await import('better-sqlite3');
  const Database = mod.default;
  db = new Database(DB, { readonly: true });
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
for (const d of ['collections', 'hadiths']) fs.mkdirSync(path.join(OUT, d), { recursive: true });
fs.mkdirSync(path.join(OUT, 'books'), { recursive: true });

const j = (file, obj) => fs.writeFileSync(file, JSON.stringify(obj));

// 1) stats
const stats = {
  collections: db.prepare('SELECT COUNT(*) n FROM collections').get().n,
  hadiths: db.prepare('SELECT COUNT(*) n FROM hadiths').get().n,
  books: db.prepare('SELECT COUNT(*) n FROM books').get().n,
};
j(path.join(OUT, 'stats.json'), stats);

// 2) collections
const collections = db.prepare('SELECT * FROM collections ORDER BY sort_order').all();
j(path.join(OUT, 'collections.json'), collections);

// 3) books index (grouped by collection)
const books = db.prepare('SELECT * FROM books ORDER BY collection_id, sort_order').all();
const booksByCol = {};
for (const b of books) (booksByCol[b.collection_id] ??= []).push(b);
j(path.join(OUT, 'books-index.json'), booksByCol);
for (const cid of Object.keys(booksByCol)) {
  fs.mkdirSync(path.join(OUT, 'books', String(cid)), { recursive: true });
}

// 4) per-collection JSON (collection + its hadith list) + per-book JSON
const selHadiths = db.prepare('SELECT * FROM hadiths WHERE collection_id = ? ORDER BY book_id, hadith_number_in_book');
for (const c of collections) {
  const hadiths = selHadiths.all(c.id);
  const perBook = {};
  fs.mkdirSync(path.join(OUT, 'books', String(c.id)), { recursive: true });
  for (const h of hadiths) (perBook[h.book_id] ??= []).push(h);
  for (const [bid, list] of Object.entries(perBook)) {
    j(path.join(OUT, 'books', String(c.id), `${bid}.json`), { bookId: Number(bid), hadiths: list });
  }
  j(path.join(OUT, 'collections', `${c.slug}.json`), { ...c, hadiths });
}

// 5) per-hadith JSON (+ word-by-word rows)
const wordsFor = db.prepare('SELECT word_index, word_ar, transliteration, root_ar, root_transliteration, morphology_pos, morphology_form, morphology_details, meaning_en FROM hadith_words WHERE hadith_id = ? ORDER BY word_index');
const all = db.prepare('SELECT * FROM hadiths').all();
for (const h of all) {
  const words = wordsFor.all(h.id);
  j(path.join(OUT, 'hadiths', `${h.id}.json`), { ...h, words });
}

// 6) daily pool (prefer graded entries)
const pool = db.prepare(`
  SELECT h.*, c.slug AS collectionSlug, c.name AS collectionName
  FROM hadiths h LEFT JOIN collections c ON c.id = h.collection_id
  ORDER BY RANDOM() LIMIT 60
`).all();
j(path.join(OUT, 'daily-pool.json'), pool);

// 7) search index (public read surface)
const idx = db.prepare(`
  SELECT h.id, h.text_ar, h.text_en, h.narrator, h.grade, h.reference, c.slug AS collectionSlug, c.name AS collectionName
  FROM hadiths h LEFT JOIN collections c ON c.id = h.collection_id
`).all();
j(path.join(OUT, 'search-index.json'), idx);

// 8) Quran ayah pool — curated famous verses (Arabic + English + reference).
// Bundled so the Daily Ayah ALWAYS renders initially on static hosting (no
// network race), and the refresh button picks the next verse client-side.
const AYAHS = [
  { ar: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', en: 'In the name of Allah, the Entirely Merciful, the Especially Merciful.', ref: "Qur'an 1:1" },
  { ar: 'إِنَّ مَعَ الْعُسْرِ يُسْرًا', en: 'For indeed, with hardship comes ease.', ref: "Qur'an 94:5" },
  { ar: 'فَإِنَّ مَعَ الْعُسْرِ يُسْرًا', en: 'So, indeed, with hardship comes ease.', ref: "Qur'an 94:6" },
  { ar: 'وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا', en: 'And whoever fears Allah — He will make for him a way out.', ref: "Qur'an 65:2" },
  { ar: 'أَلَا بِذِكْرِ اللَّهِ تَطْمَئِنُّ الْقُلُوبُ', en: 'Verily, in the remembrance of Allah do hearts find rest.', ref: "Qur'an 13:28" },
  { ar: 'إِنَّ اللَّهَ مَعَ الصَّابِرِينَ', en: 'Indeed, Allah is with those who are patient.', ref: "Qur'an 2:153" },
  { ar: 'وَاسْتَعِينُوا بِالصَّبْرِ وَالصَّلَاةِ', en: 'And seek help through patience and prayer.', ref: "Qur'an 2:45" },
  { ar: 'لَا يُكَلِّفُ اللَّهُ نَفْسًا إِلَّا وُسْعَهَا', en: 'Allah does not burden a soul beyond its capacity.', ref: "Qur'an 2:286" },
  { ar: 'وَقُل رَّبِّ زِدْنِي عِلْمًا', en: 'And say: My Lord, increase me in knowledge.', ref: "Qur'an 20:114" },
  { ar: 'وَاللَّهُ خَيْرُ الرَّازِقِينَ', en: 'And Allah is the best of providers.', ref: "Qur'an 62:11" },
  { ar: 'إِنَّ اللَّهَ لَا يُغَيِّرُ مَا بِقَوْمٍ حَتَّىٰ يُغَيِّرُوا مَا بِأَنفُسِهِمْ', en: 'Indeed, Allah will not change the condition of a people until they change what is in themselves.', ref: "Qur'an 13:11" },
  { ar: 'وَعَسَىٰ أَن تَكْرَهُوا شَيْئًا وَهُوَ خَيْرٌ لَّكُمْ', en: 'Perhaps you dislike a thing and it is good for you.', ref: "Qur'an 2:216" },
  { ar: 'وَجَعَلْنَا مِنَ الْمَاءِ كُلَّ شَيْءٍ حَيٍّ', en: 'And We made from water every living thing.', ref: "Qur'an 21:30" },
  { ar: 'فَاذْكُرُونِي أَذْكُرْكُمْ وَاشْكُرُوا لِي وَلَا تَكْفُرُونِ', en: 'So remember Me; I will remember you. And be grateful to Me and do not deny Me.', ref: "Qur'an 2:152" },
  { ar: 'وَهُوَ مَعَكُمْ أَيْنَ مَا كُنتُمْ', en: 'And He is with you wherever you are.', ref: "Qur'an 57:4" },
  { ar: 'لَا إِكْرَاهَ فِي الدِّينِ', en: 'There shall be no compulsion in religion.', ref: "Qur'an 2:256" },
  { ar: 'وَاتَّقُوا اللَّهَ وَاعْلَمُوا أَنَّ اللَّهَ بِمَا تَعْمَلُونَ بَصِيرٌ', en: 'And fear Allah and know that Allah is Seeing of what you do.', ref: "Qur'an 2:233" },
  { ar: 'رَبَّنَا آتِنَا فِي الدُّنْيَا حَسَنَةً وَفِي الْآخِرَةِ حَسَنَةً', en: 'Our Lord, give us good in this world and good in the Hereafter.', ref: "Qur'an 2:201" },
  { ar: 'إِنَّ رَبَّكَ غَفُورٌ رَّحِيمٌ', en: 'Indeed, your Lord is Forgiving and Merciful.', ref: "Qur'an 18:58" },
  { ar: 'وَلَا تَقْنَطُوا مِن رَّحْمَةِ اللَّهِ', en: 'And do not despair of the mercy of Allah.', ref: "Qur'an 39:53" },
  { ar: 'إِنَّمَا الْمُؤْمِنُونَ إِخْوَةٌ', en: 'The believers are but brothers.', ref: "Qur'an 49:10" },
  { ar: 'وَاعْتَصِمُوا بِحَبْلِ اللَّهِ جَمِيعًا', en: 'And hold firmly to the rope of Allah, all of you.', ref: "Qur'an 3:103" },
  { ar: 'كُنتُمْ خَيْرَ أُمَّةٍ أُخْرِجَتْ لِلنَّاسِ', en: 'You are the best nation produced for mankind.', ref: "Qur'an 3:110" },
  { ar: 'يُرِيدُ اللَّهُ بِكُمُ الْيُسْرَ', en: 'Allah intends for you ease.', ref: "Qur'an 2:185" },
  { ar: 'وَأَقِمِ الصَّلَاةَ لِذِكْرِي', en: 'And establish prayer for My remembrance.', ref: "Qur'an 20:14" },
  { ar: 'وَمَا تَوْفِيقِي إِلَّا بِاللَّهِ', en: 'And my success is only through Allah.', ref: "Qur'an 11:88" },
  { ar: 'فَاسْتَبِقُوا الْخَيْرَاتِ', en: 'So race to goodness.', ref: "Qur'an 2:148" },
  { ar: 'إِنَّ اللَّهَ يُحِبُّ الْمُتَّكِلِينَ', en: 'Indeed, Allah loves those who rely upon Him.', ref: "Qur'an 3:159" },
];
j(path.join(OUT, 'ayahs.json'), AYAHS);

// manifest (sizes for sanity)
const files = [];
const walk = (dir, base = '') => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, path.join(base, e.name));
    else files.push({ path: path.join(base, e.name), bytes: fs.statSync(p).size });
  }
};
walk(OUT);
const total = files.reduce((a, f) => a + f.bytes, 0);
console.log(`static data emitted: ${files.length} files, ${(total / 1048576).toFixed(2)} MB`);
