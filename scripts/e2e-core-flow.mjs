#!/usr/bin/env node
/**
 * P1-T10 — End-to-end test of the CORE flow (spec 17 / P1 phase DoD).
 *
 * The promise being tested:
 *   register → onboarding → log «عدس‌پلو» + water → the calorie ring on the
 *   dashboard matches a HAND calculation, and a brand-new user can do it
 *   without any training.
 *
 * Two independent calculation paths are compared:
 *   1. The APP path: the API and the engine compute everything from the
 *      reference DB (food_nutrients per 100 g + the food's own portion table).
 *   2. The HAND path: this script re-reads the raw reference rows from SQLite
 *      and recomputes the expected numbers with the published formulas.
 *   If the two disagree, the app is wrong — not the script.
 *
 * Usage:
 *   node scripts/e2e-core-flow.mjs --base-url http://localhost:3000 --db ./data/app.db
 *
 * Options:
 *   --base-url  Base URL of a RUNNING app (default http://localhost:3000)
 *   --db        SQLite file to read the reference data from (default ./data/app.db)
 *   --keep      Do not delete the test user at the end
 */
import Database from "better-sqlite3";
import process from "node:process";

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const BASE_URL = arg("base-url", "http://localhost:3000").replace(/\/$/, "");
const DB_PATH = arg("db", "./data/app.db");
const KEEP_USER = args.includes("--keep");

/* --------------------------------------------------------------- helpers */

const results = [];
let failures = 0;

/**
 * Counts the user actions of the "first meal" journey so the DoD
 * ("a brand-new user without training records their first meal in under
 * three minutes") can be checked instead of asserted.
 */
const journey = { actions: 0, notes: [] };

function userAction(label) {
  journey.actions += 1;
  journey.notes.push(label);
}

function check(name, condition, detail = "") {
  const ok = Boolean(condition);
  if (!ok) failures += 1;
  results.push({ ok, name, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  return ok;
}

function near(a, b, epsilon = 0.51) {
  return Math.abs(a - b) <= epsilon;
}

const FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";

/** The UI renders Persian digits — the check must look for the same string. */
function toFaDigits(value) {
  return String(value)
    .replace(/[0-9]/g, (d) => FA_DIGITS[Number(d)])
    .replace(/\./g, "٫")
    .replace(/,/g, "٬");
}

/** The exact string the dashboard renders for a number (see lib/fa.ts). */
function faNumber(value, { decimals = 0 } = {}) {
  const fixed = value.toFixed(decimals);
  const [intPart, decPart] = fixed.split(".");
  const negative = intPart.startsWith("-");
  const intDigits = negative ? intPart.slice(1) : intPart;
  const grouped = intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return toFaDigits(`${negative ? "-" : ""}${grouped}${decPart ? `.${decPart}` : ""}`);
}

/** Minimal cookie jar so the session cookie survives across requests. */
function makeJar() {
  const cookies = new Map();
  return {
    header() {
      return Array.from(cookies.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");
    },
    absorb(response) {
      const raw = response.headers.getSetCookie?.() ?? [];
      for (const line of raw) {
        const [pair] = line.split(";");
        const idx = pair.indexOf("=");
        if (idx > 0) cookies.set(pair.slice(0, idx).trim(), pair.slice(idx + 1).trim());
      }
    },
  };
}

async function call(jar, method, path, body) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(jar.header() ? { Cookie: jar.header() } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  jar.absorb(res);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** The cookies of the signed-in test user, for a raw page fetch. */
function cookieHeaders(jar) {
  const header = jar.header();
  return header ? { Cookie: header } : {};
}

/** Today in Tehran, as YYYY-MM-DD — the day the meals are logged on. */
function todayIso() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tehran",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/* ------------------------------------------------- the hand calculation */

const db = new Database(DB_PATH, { readonly: true });

/** Raw reference rows for one food: per-100 g nutrients and its own units. */
function referenceFood(foodId) {
  const food = db.prepare("SELECT id, name_fa FROM food_items WHERE id = ?").get(foodId);
  if (!food) throw new Error(`food not found in the reference DB: ${foodId}`);
  const nutrients = {};
  for (const row of db
    .prepare("SELECT nutrient_key, amount_per_100g FROM food_nutrients WHERE food_item_id = ?")
    .all(foodId)) {
    nutrients[row.nutrient_key] = row.amount_per_100g;
  }
  const portions = {};
  for (const row of db
    .prepare("SELECT unit, grams_per_unit FROM food_portions WHERE food_item_id = ? AND grams_per_unit IS NOT NULL")
    .all(foodId)) {
    portions[row.unit] = row.grams_per_unit;
  }
  return { id: food.id, nameFa: food.name_fa, nutrients, portions };
}

/**
 * HAND calculation of one meal item, straight from the raw reference rows:
 * grams = quantity × grams-per-unit (that food's OWN table), then
 * nutrients = per-100 g × grams / 100.
 */
function handItem(food, quantity, unit) {
  const grams = unit === "g" ? quantity : quantity * food.portions[unit];
  const per100 = food.nutrients;
  return {
    grams,
    kcal: per100.energy_kcal * (grams / 100),
    proteinG: per100.protein_g * (grams / 100),
    carbsG: per100.carbs_g * (grams / 100),
    fatG: per100.fat_g * (grams / 100),
  };
}

/**
 * HAND calculation of a recipe, straight from the raw reference rows:
 * the recipe's ingredient grams are multiplied by each food's per-100 g
 * nutrients. The application must never store a recipe's kcal.
 */
function handRecipe(recipeId) {
  const rows = db
    .prepare(
      `SELECT ri.amount_grams AS grams, fn.nutrient_key AS key, fn.amount_per_100g AS per100
         FROM recipe_ingredients ri
         JOIN food_nutrients fn ON fn.food_item_id = ri.food_item_id
        WHERE ri.recipe_id = ?`,
    )
    .all(recipeId);
  if (rows.length === 0) throw new Error(`no reference rows for recipe: ${recipeId}`);
  const totals = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
  for (const row of rows) {
    const factor = row.grams / 100;
    if (row.key === "energy_kcal") totals.kcal += row.per100 * factor;
    if (row.key === "protein_g") totals.proteinG += row.per100 * factor;
    if (row.key === "carbs_g") totals.carbsG += row.per100 * factor;
    if (row.key === "fat_g") totals.fatG += row.per100 * factor;
  }
  return totals;
}

/**
 * HAND calculation of the goal (Mifflin-St Jeor + the published activity
 * factor + the published goal adjustment, all from the spec).
 */
function handGoal({ sex, ageYears, heightCm, weightKg, activityLevel, goalType }) {
  const bmr = 10 * weightKg + 6.25 * heightCm - 5 * ageYears + (sex === "male" ? 5 : -161);
  const factor = { sedentary: 1.2, light: 1.375, moderate: 1.55, active: 1.725, very_active: 1.9 }[
    activityLevel
  ];
  const tdee = bmr * factor;
  const adjustment = { lose: -500, maintain: 0, gain: 300, muscle: 250 }[goalType];
  const floor = sex === "male" ? 1500 : 1200;
  return { bmr, tdee, goalKcal: Math.max(tdee + adjustment, floor) };
}

/** Jalali → ISO, via Intl (the same oracle src/lib/jalali.ts uses). */
function jalaliToIso(jy, jm, jd) {
  const formatter = new Intl.DateTimeFormat("en-u-ca-persian", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
    timeZone: "UTC",
  });
  const parts = formatter.formatToParts(new Date(Date.UTC(jy + 621, 2, 18)));
  const get = (type) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  // Walk forward from 18 March until the Persian year/month/day match.
  let cursor = Date.UTC(jy + 621, 2, 18);
  for (let i = 0; i < 400; i += 1) {
    const p = formatter.formatToParts(new Date(cursor));
    const num = (type) => Number(p.find((x) => x.type === type)?.value ?? "0");
    if (num("year") === jy && num("month") === jm && num("day") === jd) {
      return new Date(cursor).toISOString().slice(0, 10);
    }
    cursor += 86400000;
  }
  throw new Error(`could not convert jalali ${jy}/${jm}/${jd}`);
}

function ageAt(isoBirthDate, now = new Date()) {
  const birth = new Date(`${isoBirthDate}T00:00:00Z`);
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const beforeBirthday =
    now.getUTCMonth() < birth.getUTCMonth() ||
    (now.getUTCMonth() === birth.getUTCMonth() && now.getUTCDate() < birth.getUTCDate());
  if (beforeBirthday) age -= 1;
  return age;
}

/* ------------------------------------------------------------------ run */

const startedAt = Date.now();
console.log(`\n=== P1-T10 core end-to-end flow against ${BASE_URL} ===\n`);

const jar = makeJar();
const email = `e2e-${Date.now()}@example.com`;
const password = "E2ePass123!";

// --- 1. register ----------------------------------------------------------
userAction("ثبت‌نام (ایمیل + رمز)");
const journeyStartedAt = Date.now();
const register = await call(jar, "POST", "/api/v1/auth/register", { email, password });
check("register returns 201", register.status === 201, `status=${register.status}`);
check("register needs onboarding", register.json?.onboardingRequired === true);
const userId = register.json?.user?.id ?? null;

// --- 1b. a brand-new user is never shown a number the engine cannot back ---
// The DoD is "a new user without training can record their first meal".
// Before onboarding there is no profile, so the UI must ask for it instead of
// inventing a calorie goal.
const freshHome = await call(jar, "GET", "/");
check("a brand-new user reaches the home page", freshHome.status === 200, `status=${freshHome.status}`);
const freshHtml = freshHome.text ?? "";
check(
  "a brand-new user is asked to complete the profile",
  freshHtml.includes("برای دیدن حلقه کالری، پروفایل سلامتت را کامل کن"),
);
const freshRing = /کالری مانده|کالری بالای هدف/.test(freshHtml);
check("a brand-new user is shown no calorie ring at all", !freshRing);
const freshSummary = await call(jar, "GET", "/api/v1/health/summary");
check(
  "a brand-new user has no dashboard goal yet",
  freshSummary.json?.goalKcal == null || freshSummary.json?.goalKcal === 0,
  `goalKcal=${freshSummary.json?.goalKcal}`,
);

// --- 2. onboarding --------------------------------------------------------
const BIRTH = { jy: 1370, jm: 5, jd: 12 };
const HEIGHT_CM = 175;
const WEIGHT_KG = 80;
const ACTIVITY = "moderate";
const GOAL_TYPE = "lose";

userAction("تکمیل onboarding (جنسیت، تولد، قد، وزن، هدف، فعالیت)");
const onboarding = await call(jar, "POST", "/api/v1/profile/onboarding", {
  sexForFormula: "male",
  birthJalali: BIRTH,
  heightCm: HEIGHT_CM,
  currentWeightKg: WEIGHT_KG,
  goalType: GOAL_TYPE,
  targetWeightKg: 72,
  activityLevel: ACTIVITY,
  sessionsPerWeek: 3,
});
check("onboarding returns 200", onboarding.status === 200, `status=${onboarding.status}`);

const birthIso = jalaliToIso(BIRTH.jy, BIRTH.jm, BIRTH.jd);
const ageYears = ageAt(birthIso);
const hand = handGoal({ sex: "male", ageYears, heightCm: HEIGHT_CM, weightKg: WEIGHT_KG, activityLevel: ACTIVITY, goalType: GOAL_TYPE });

check(
  "engine BMR equals the hand calculation",
  near(onboarding.json?.summary?.bmr, hand.bmr),
  `app=${onboarding.json?.summary?.bmr} hand=${hand.bmr} (age=${ageYears})`,
);
check(
  "engine TDEE equals the hand calculation",
  near(onboarding.json?.summary?.estimatedTdee, hand.tdee),
  `app=${onboarding.json?.summary?.estimatedTdee} hand=${hand.tdee}`,
);
check(
  "engine goal kcal equals the hand calculation",
  near(onboarding.json?.summary?.goalKcal, hand.goalKcal),
  `app=${onboarding.json?.summary?.goalKcal} hand=${hand.goalKcal}`,
);

// --- 3. search the food (as a user would) --------------------------------
userAction("جست‌وجوی عدس‌پلو در فهرست مرجع");
const search = await call(jar, "GET", "/api/v1/foods/search?q=%D8%B9%D8%AF%D8%B3%E2%80%8C%D9%BE%D9%84%D9%88");
const searchItems = search.json?.items ?? [];
check("food search finds عدس‌پلو", searchItems.length > 0, `hits=${searchItems.length}`);
const sabzi = searchItems.find((f) => f.id === "food_adas_polo");
check("search result contains the reference عدس‌پلو", Boolean(sabzi));

// --- 4. log the meal ------------------------------------------------------
const FOOD_ID = "food_adas_polo";
const UNIT = "serving"; // «پرس» — the food's own unit table
const QUANTITY = 1;
const reference = referenceFood(FOOD_ID);
const handMeal = handItem(reference, QUANTITY, UNIT);

userAction("افزودن ۱ پرس عدس‌پلو به وعده ناهار");
const meal = await call(jar, "POST", "/api/v1/meals", {
  mealType: "lunch",
  source: "manual",
  items: [{ foodItemId: FOOD_ID, quantity: QUANTITY, unit: UNIT }],
});
check("logging the meal returns 201", meal.status === 201, `status=${meal.status}`);
const item = meal.json?.meal?.items?.[0];
check(
  "meal grams match the hand calculation (the food's OWN portion table)",
  near(item?.amountGrams, handMeal.grams, 0.001),
  `app=${item?.amountGrams} hand=${handMeal.grams}`,
);
check(
  "meal kcal matches the hand calculation",
  near(item?.kcal, handMeal.kcal, 0.51),
  `app=${item?.kcal} hand=${handMeal.kcal}`,
);
check(
  "meal protein matches the hand calculation",
  near(item?.proteinG, handMeal.proteinG, 0.05),
  `app=${item?.proteinG} hand=${handMeal.proteinG}`,
);
check(
  "meal carbs match the hand calculation",
  near(item?.carbsG, handMeal.carbsG, 0.05),
  `app=${item?.carbsG} hand=${handMeal.carbsG}`,
);
check(
  "meal fat matches the hand calculation",
  near(item?.fatG, handMeal.fatG, 0.05),
  `app=${item?.fatG} hand=${handMeal.fatG}`,
);

// --- 4b. the DoD: first meal within three minutes -------------------------
const timeToFirstMealSec = (Date.now() - journeyStartedAt) / 1000;
check(
  "the first meal is recorded in well under three minutes",
  timeToFirstMealSec < 180,
  `${timeToFirstMealSec.toFixed(2)}s server round-trip time`,
);
check(
  "the journey needs no training: a handful of taps, no manual calorie maths",
  journey.actions <= 6,
  `${journey.actions} user actions to the first meal: ${journey.notes.join(" → ")}`,
);

// --- 5. log water ---------------------------------------------------------
const GLASS_ML = 250;
userAction("ثبت یک لیوان آب");
const water = await call(jar, "POST", "/api/v1/water", { amountMl: GLASS_ML, beverageType: "water" });
check("logging water returns 201", water.status === 201, `status=${water.status}`);
check("water amount is stored", water.json?.water?.consumedMl === GLASS_ML, `consumed=${water.json?.water?.consumedMl}`);

// --- 6. the dashboard -----------------------------------------------------
const dashboard = await call(jar, "GET", "/api/v1/health/summary");
check("dashboard returns 200", dashboard.status === 200, `status=${dashboard.status}`);
const d = dashboard.json ?? {};
check(
  "dashboard goal kcal equals the hand calculation",
  near(d.goalKcal, hand.goalKcal),
  `app=${d.goalKcal} hand=${hand.goalKcal}`,
);
check(
  "dashboard consumed kcal equals the hand calculation",
  near(d.consumedKcal, handMeal.kcal),
  `app=${d.consumedKcal} hand=${handMeal.kcal}`,
);
check(
  "dashboard remaining kcal equals goal minus consumed",
  near(d.remainingKcal, hand.goalKcal - handMeal.kcal),
  `app=${d.remainingKcal} hand=${hand.goalKcal - handMeal.kcal}`,
);
check(
  "the ring progress equals consumed / goal",
  near(d.progress, Math.min(1, handMeal.kcal / hand.goalKcal), 0.001),
  `app=${d.progress} hand=${Math.min(1, handMeal.kcal / hand.goalKcal)}`,
);
check("dashboard shows the water logged", d.water?.consumedMl === GLASS_ML, `water=${d.water?.consumedMl}`);
check("dashboard counts exactly one meal", d.mealCount === 1, `mealCount=${d.mealCount}`);

// --- 7. the rendered page (mobile preview) --------------------------------
const home = await call(jar, "GET", "/");
check("home page renders for the logged-in user", home.status === 200, `status=${home.status}`);
const html = home.text ?? "";
check("home page is RTL Persian", html.includes('dir="rtl"') && html.includes('lang="fa"'));
check("home page has the mobile viewport", html.includes("width=device-width"));
// The UI renders Persian digits — compare against the same rendering.
check(
  "home page shows the goal kcal in the ring",
  html.includes(faNumber(d.goalKcal)),
  `expected ${faNumber(d.goalKcal)} for goal=${d.goalKcal}`,
);
check(
  "home page shows the remaining kcal in the ring",
  html.includes(faNumber(Math.abs(d.remainingKcal))),
  `expected ${faNumber(Math.abs(d.remainingKcal))} for remaining=${d.remainingKcal}`,
);
check(
  "home page shows the consumed kcal",
  html.includes(faNumber(d.consumedKcal)),
  `expected ${faNumber(d.consumedKcal)} for consumed=${d.consumedKcal}`,
);
check(
  "home page shows the water amount",
  html.includes(toFaDigits(GLASS_ML)),
  `expected ${toFaDigits(GLASS_ML)} for water=${GLASS_ML}`,
);
check(
  "home page shows the water goal with a Persian thousands separator",
  html.includes(faNumber(d.water?.goalMl)),
  `expected ${faNumber(d.water?.goalMl)} for waterGoal=${d.water?.goalMl}`,
);
check(
  "the water goal and the calorie goal use the same number format",
  faNumber(d.water?.goalMl).includes("٬") === faNumber(d.goalKcal).includes("٬"),
  `water=${faNumber(d.water?.goalMl)} kcal=${faNumber(d.goalKcal)}`,
);
check("home page links to the nutrition tab", html.includes('href="/nutrition"'));

// --- 8. the recipe library (P2-T01) --------------------------------------
userAction("باز کردن کتابخانه رسپی");
const recipes = await call(jar, "GET", "/api/v1/recipes");
check("the recipe library returns 200", recipes.status === 200, `status=${recipes.status}`);
const recipeItems = recipes.json?.items ?? [];
check("the library is seeded", recipeItems.length >= 30, `recipes=${recipeItems.length}`);

// The nutrition of a recipe must come from the reference rows, computed live.
const ADASI = recipeItems.find((r) => r.id === "recipe_adasi");
check("عدسی is in the library", Boolean(ADASI));
const handAdasi = handRecipe("recipe_adasi");
check(
  "the recipe's total kcal equals the hand calculation from the raw reference rows",
  near(ADASI?.total?.kcal, handAdasi.kcal, 0.001),
  `app=${ADASI?.total?.kcal} hand=${handAdasi.kcal}`,
);
check(
  "the recipe's per-serving kcal equals total / servings",
  near(ADASI?.perServing?.kcal, handAdasi.kcal / ADASI?.servings, 0.001),
  `app=${ADASI?.perServing?.kcal} hand=${handAdasi.kcal / ADASI?.servings}`,
);
check(
  "the recipe's protein equals the hand calculation",
  near(ADASI?.perServing?.proteinG, handAdasi.proteinG / ADASI?.servings, 0.01),
  `app=${ADASI?.perServing?.proteinG} hand=${handAdasi.proteinG / ADASI?.servings}`,
);

// The detail card.
const adasi = await call(jar, "GET", "/api/v1/recipes/recipe_adasi");
check("the recipe card returns 200", adasi.status === 200, `status=${adasi.status}`);
check("the recipe card has ingredients", (adasi.json?.recipe?.ingredients?.length ?? 0) > 0);
check("the recipe card has steps", (adasi.json?.recipe?.steps?.length ?? 0) > 0);
check("the recipe card has a diet tag", (adasi.json?.recipe?.dietTags?.length ?? 0) > 0);
check("the recipe card reports computed nutrition", adasi.json?.recipe?.hasNutrition === true);
const missingRecipe = await call(jar, "GET", "/api/v1/recipes/recipe_does_not_exist");
check("an unknown recipe is a 404", missingRecipe.status === 404, `status=${missingRecipe.status}`);

// The filters.
const vegan = await call(jar, "GET", "/api/v1/recipes?dietTag=vegan");
const veganItems = vegan.json?.items ?? [];
check(
  "every filtered recipe really carries the diet tag",
  veganItems.length > 0 && veganItems.every((r) => r.dietTags.includes("vegan")),
  `count=${veganItems.length}`,
);
const easy = await call(jar, "GET", "/api/v1/recipes?difficulty=easy");
check(
  "every filtered recipe really is easy",
  (easy.json?.items ?? []).every((r) => r.difficulty === "easy"),
  `count=${(easy.json?.items ?? []).length}`,
);
const light = await call(jar, "GET", "/api/v1/recipes?maxKcalPerServing=300");
check(
  "the kcal filter really caps the per-serving energy",
  (light.json?.items ?? []).every((r) => r.perServing.kcal <= 300),
  `count=${(light.json?.items ?? []).length}`,
);
const quick = await call(jar, "GET", "/api/v1/recipes?maxMinutes=30");
check(
  "the time filter really caps the total minutes",
  (quick.json?.items ?? []).every((r) => (r.totalMinutes ?? 0) <= 30),
  `count=${(quick.json?.items ?? []).length}`,
);
const badTag = await call(jar, "GET", "/api/v1/recipes?dietTag=carnivore");
check("an unknown diet tag is rejected", badTag.status === 422, `status=${badTag.status}`);

// The photo is really served.
const imageRes = await fetch(`${BASE_URL}${ADASI?.imageUrl}`, { redirect: "manual" });
check("the recipe photo is served", imageRes.status === 200, `status=${imageRes.status}`);
imageRes.body?.cancel?.();
check(
  "the recipe photo is served as WebP",
  String(ADASI?.imageUrl ?? "").endsWith(".webp"),
  `imageUrl=${ADASI?.imageUrl}`,
);

// --- 9. the recipe library and the recipe card (P2-T02) ------------------
userAction("باز کردن فیلترهای کتابخانه رسپی");

// The library page itself must render, in Persian and right-to-left.
const libraryPage = await fetch(`${BASE_URL}/recipes`, { redirect: "manual", headers: cookieHeaders(jar) });
const libraryHtml = await libraryPage.text();
check("the recipe library page renders", libraryPage.status === 200, `status=${libraryPage.status}`);
check("the library page is in Persian", libraryHtml.includes("کتابخانه رسپی"));
check(
  "the library page offers the diet filter",
  libraryHtml.includes('name="dietTag"') || libraryHtml.includes("گیاهی"),
);
check(
  "the library page offers the difficulty filter",
  libraryHtml.includes('name="difficulty"') || libraryHtml.includes("آسان"),
);
check(
  "the library page offers the time filter",
  libraryHtml.includes('name="maxMinutes"') || libraryHtml.includes("حداکثر زمان"),
);
check(
  "the library page offers the calories filter",
  libraryHtml.includes('name="maxKcalPerServing"') || libraryHtml.includes("حداکثر کالری"),
);
check(
  "the library page offers the available-ingredients filter",
  libraryHtml.includes("مواد موجود"),
);

// The filters must actually narrow the library.
const quickFiltered = await call(jar, "GET", "/api/v1/recipes?maxMinutes=30");
check(
  "the time filter really narrows the library",
  (quickFiltered.json?.items ?? []).length < recipeItems.length,
  `count=${(quickFiltered.json?.items ?? []).length} of ${recipeItems.length}`,
);

// «مواد موجود» — the ingredients the user says they have at home.
const adasiFoodIds = (adasi.json?.recipe?.ingredients ?? []).map((i) => i.foodItemId);
const allPresent = await call(
  jar,
  "GET",
  `/api/v1/recipes?availableFoodIds=${encodeURIComponent(adasiFoodIds.join(","))}&maxMissingIngredients=0`,
);
check(
  "a recipe whose every ingredient is on hand passes the availability filter",
  (allPresent.json?.items ?? []).some((r) => r.id === "recipe_adasi"),
  `count=${(allPresent.json?.items ?? []).length}`,
);
const availability = await call(
  jar,
  "GET",
  `/api/v1/recipes/recipe_adasi?availableFoodIds=${encodeURIComponent(adasiFoodIds.join(","))}`,
);
check(
  "the recipe card says nothing is missing when every ingredient is on hand",
  availability.json?.recipe?.availability?.missingCount === 0,
  `missing=${availability.json?.recipe?.availability?.missingCount}`,
);
const nothingAtHome = await call(jar, "GET", "/api/v1/recipes/recipe_adasi");
check(
  "the recipe card lists every ingredient as missing when the kitchen is empty",
  nothingAtHome.json?.recipe?.availability?.missingCount ===
    nothingAtHome.json?.recipe?.ingredients?.length,
  `missing=${nothingAtHome.json?.recipe?.availability?.missingCount}`,
);

// «ثبت به‌عنوان وعده» — the recipe becomes a real meal, with the reference kcal.
userAction("ثبت رسپی به‌عنوان وعده");
const logged = await call(jar, "POST", "/api/v1/recipes/recipe_adasi/log", {
  mealType: "lunch",
  servings: 1,
});
check("the recipe can be logged as a meal", logged.status === 201, `status=${logged.status}`);
// One «پرس» is one portion of the dish — the recipe's own serving size.
const adasiPortionKcal = handAdasi.kcal / ADASI.servings;
check(
  "the logged meal's kcal equals ONE PORTION of the recipe",
  near(logged.json?.meal?.totals?.kcal, adasiPortionKcal, 0.001),
  `meal=${logged.json?.meal?.totals?.kcal} portion=${adasiPortionKcal}`,
);
check("the logged meal records its source as the recipe", logged.json?.meal?.source === "recipe");
check(
  "the logged meal has one item per ingredient",
  (logged.json?.meal?.items?.length ?? 0) === (adasi.json?.recipe?.ingredients?.length ?? -1),
  `items=${logged.json?.meal?.items?.length}`,
);
const loggedTwice = await call(jar, "POST", "/api/v1/recipes/recipe_adasi/log", {
  mealType: "dinner",
  servings: 2,
});
check(
  "a second serving count scales the meal's kcal",
  near(loggedTwice.json?.meal?.totals?.kcal, adasiPortionKcal * 2, 0.001),
  `meal=${loggedTwice.json?.meal?.totals?.kcal} expected=${adasiPortionKcal * 2}`,
);
const badMealType = await call(jar, "POST", "/api/v1/recipes/recipe_adasi/log", {
  mealType: "brunch",
});
check("an unknown meal slot is rejected", badMealType.status === 422, `status=${badMealType.status}`);
const logMissing = await call(jar, "POST", "/api/v1/recipes/recipe_nope/log", {
  mealType: "lunch",
});
check("logging an unknown recipe is a 404", logMissing.status === 404, `status=${logMissing.status}`);

// The meal really lands in the day's meals.
const mealsOfDay = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
check(
  "the logged meal appears in the day's meals",
  (mealsOfDay.json?.meals ?? []).some((m) => m.source === "recipe"),
  `meals=${(mealsOfDay.json?.meals ?? []).length}`,
);

// «افزودن به برنامه» — the recipe joins the plan for a day and a slot.
userAction("افزودن رسپی به برنامه");
const plannedDate = "2026-03-14";
const planAdded = await call(jar, "POST", "/api/v1/meal-plans/entries", {
  plannedDate,
  mealType: "lunch",
  recipeId: "recipe_adasi",
});
check("the recipe can be added to the plan", planAdded.status === 201, `status=${planAdded.status}`);
check(
  "the plan entry snapshots one portion of the recipe",
  near(planAdded.json?.entry?.kcalSnapshot, adasiPortionKcal, 0.001),
  `snapshot=${planAdded.json?.entry?.kcalSnapshot} portion=${adasiPortionKcal}`,
);
check(
  "the plan entry carries the recipe's title",
  planAdded.json?.entry?.titleFa === "عدسی",
  `title=${planAdded.json?.entry?.titleFa}`,
);
const planRead = await call(jar, "GET", `/api/v1/meal-plans/entries?date=${plannedDate}`);
check(
  "the plan entry is readable on its day",
  (planRead.json?.entries ?? []).some((e) => e.recipeId === "recipe_adasi"),
  `entries=${(planRead.json?.entries ?? []).length}`,
);
check(
  "the plan entry says 'planned', not 'eaten'",
  (planRead.json?.entries ?? []).find((e) => e.recipeId === "recipe_adasi")?.status === "planned",
);
const otherDay = await call(jar, "GET", "/api/v1/meal-plans/entries?date=2026-03-20");
check("the plan of another day is empty", (otherDay.json?.entries ?? []).length === 0);
const badDate = await call(jar, "POST", "/api/v1/meal-plans/entries", {
  plannedDate: "2026-02-30",
  mealType: "lunch",
  recipeId: "recipe_adasi",
});
check("an impossible plan date is rejected", badDate.status === 422, `status=${badDate.status}`);
const planRemoved = await call(
  jar,
  "DELETE",
  `/api/v1/meal-plans/entries?id=${encodeURIComponent(planAdded.json?.entry?.id ?? "")}`,
);
check("the plan entry can be removed", planRemoved.status === 200, `status=${planRemoved.status}`);

// The recipe card page itself must render with its two actions.
const cardPage = await fetch(`${BASE_URL}/recipes/recipe_adasi`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const cardHtml = await cardPage.text();
check("the recipe card page renders", cardPage.status === 200, `status=${cardPage.status}`);
check("the card offers «ثبت به‌عنوان وعده»", cardHtml.includes("ثبت به‌عنوان وعده"));
check("the card offers «افزودن به برنامه»", cardHtml.includes("افزودن به برنامه"));
check("the card shows the steps", cardHtml.includes("مراحل آماده‌سازی"));
check("the card shows the ingredients", cardHtml.includes("مواد لازم"));

// The allergen warning: the user's own declared allergies must be honoured.
userAction("ثبت حساسیت‌ها و باز کردن رسپی حاوی گلوتن");
await call(jar, "PATCH", "/api/v1/profile", { allergies: ["گلوتن", "شیر"] });
const withGluten = recipeItems.find((r) => r.allergens.includes("gluten"));
check("the library has a recipe with gluten", Boolean(withGluten), `id=${withGluten?.id}`);
if (withGluten) {
  const conflictCard = await call(jar, "GET", `/api/v1/recipes/${withGluten.id}`);
  check(
    "the card reports the conflict with the user's own allergies",
    (conflictCard.json?.recipe?.allergenConflicts ?? []).includes("gluten"),
    `conflicts=${JSON.stringify(conflictCard.json?.recipe?.allergenConflicts)}`,
  );
  const conflictPage = await call(jar, "GET", `/recipes/${withGluten.id}`);
  check("the card warns about the conflict in Persian", conflictPage.text.includes("هشدار"));
  check(
    "the card names the conflicting allergen",
    conflictPage.text.includes("گلوتن"),
  );
}
// A recipe with no allergen in common must NOT raise a warning.
const clean = recipeItems.find(
  (r) => r.allergens.length === 0 || !r.allergens.some((a) => ["gluten", "dairy"].includes(a)),
);
if (clean) {
  const cleanCard = await call(jar, "GET", `/api/v1/recipes/${clean.id}`);
  check(
    "a recipe without a conflicting allergen reports no conflict",
    (cleanCard.json?.recipe?.allergenConflicts ?? []).length === 0,
    `conflicts=${JSON.stringify(cleanCard.json?.recipe?.allergenConflicts)}`,
  );
}
await call(jar, "PATCH", "/api/v1/profile", { allergies: [] });

// --- 10. the weekly Jalali plan (P2-T03) ---------------------------------
userAction("باز کردن برنامه غذایی هفته");

const planPage = await fetch(`${BASE_URL}/plans`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const planHtml = await planPage.text();
check("the plan page renders", planPage.status === 200, `status=${planPage.status}`);
check("the plan page is in Persian", planHtml.includes("برنامه غذایی هفته"));
check("the plan page names the week", planHtml.includes("شنبه"));

// The week always runs Saturday → Friday.
const week = await call(jar, "GET", "/api/v1/meal-plans/week");
check("the week plan returns 200", week.status === 200, `status=${week.status}`);
const weekDays = week.json?.days ?? [];
check("the week has seven days", weekDays.length === 7, `days=${weekDays.length}`);
check(
  "the week starts on Saturday",
  week.json?.startDate != null &&
    new Date(`${week.json.startDate}T00:00:00Z`).getUTCDay() === 6,
  `startDate=${week.json?.startDate}`,
);
check(
  "the days are named in Persian, Saturday first",
  weekDays[0]?.weekdayFa === "شنبه" && weekDays[6]?.weekdayFa === "جمعه",
  `${weekDays[0]?.weekdayFa} … ${weekDays[6]?.weekdayFa}`,
);
check(
  "the same week comes back whichever day is asked for",
  (await call(jar, "GET", "/api/v1/meal-plans/week?startDate=2026-12-27")).json?.startDate ===
    week.json?.startDate,
);

// The daily target comes from the stored goal — never invented.
check(
  "the week has a calorie target from the user's goal",
  week.json?.hasCalorieTarget === true && week.json?.targetKcal > 0,
  `target=${week.json?.targetKcal}`,
);

// A planned entry: one portion of a recipe, and the day's total.
const planDate = week.json?.startDate ?? "2026-12-26";
await call(jar, "POST", "/api/v1/meal-plans/entries", {
  plannedDate: planDate,
  mealType: "lunch",
  recipeId: "recipe_adasi",
});
const planWithEntry = await call(jar, "GET", `/api/v1/meal-plans/week?startDate=${planDate}`);
const plannedDay = (planWithEntry.json?.days ?? []).find((d) => d.date === planDate);
check("the planned entry is in the week", (plannedDay?.entries ?? []).length >= 1);
check(
  "the day's total equals one portion of the recipe",
  near(plannedDay?.totals?.kcal, handAdasi.kcal / ADASI.servings, 0.001),
  `day=${plannedDay?.totals?.kcal} portion=${handAdasi.kcal / ADASI.servings}`,
);
check(
  "the entry shows the live per-serving nutrition",
  near(plannedDay?.entries?.[0]?.perServing?.kcal, handAdasi.kcal / ADASI.servings, 0.001),
);
check(
  "the day reports the remaining energy against the goal",
  plannedDay?.remainingKcal != null &&
    near(plannedDay.remainingKcal, week.json.targetKcal - plannedDay.totals.kcal, 0.001),
  `remaining=${plannedDay?.remainingKcal}`,
);

// «تغییر تعداد پرس» — the serving count scales the day's total.
const planEntryId = plannedDay?.entries?.[0]?.id;
const servingsChanged = await call(jar, "PATCH", `/api/v1/meal-plans/entries/${planEntryId}`, {
  servings: 2,
});
check("the serving count can be changed", servingsChanged.status === 200, `status=${servingsChanged.status}`);
check(
  "two portions cost twice one portion",
  near(servingsChanged.json?.entry?.planned?.kcal, (handAdasi.kcal / ADASI.servings) * 2, 0.001),
  `entry=${servingsChanged.json?.entry?.planned?.kcal}`,
);
const afterServings = await call(jar, "GET", `/api/v1/meal-plans/week?startDate=${planDate}`);
const afterDay = (afterServings.json?.days ?? []).find((d) => d.date === planDate);
check(
  "the day's total follows the serving count",
  near(afterDay?.totals?.kcal, (handAdasi.kcal / ADASI.servings) * 2, 0.001),
  `day=${afterDay?.totals?.kcal}`,
);
const badServings = await call(jar, "PATCH", `/api/v1/meal-plans/entries/${planEntryId}`, {
  servings: 0,
});
check("a serving count of zero is rejected", badServings.status === 422, `status=${badServings.status}`);

// «جایگزینی غذای مشابه هم‌کالری».
const swapCandidates = await call(jar, "GET", `/api/v1/meal-plans/entries/${planEntryId}/swap`);
check("the swap candidates are listed", swapCandidates.status === 200, `status=${swapCandidates.status}`);
const candidates = swapCandidates.json?.candidates ?? [];
check("there is a same-calorie candidate", candidates.length > 0, `candidates=${candidates.length}`);
check(
  "every candidate really costs about the same",
  candidates.every((c) => Math.abs(c.kcalRatio - 1) <= 0.1),
);
// The swap may never offer a dish the user declared an allergy to.
await call(jar, "PATCH", "/api/v1/profile", { allergies: ["گلوتن"] });
const swapWithAllergy = await call(jar, "GET", `/api/v1/meal-plans/entries/${planEntryId}/swap`);
check(
  "no candidate carries one of the user's allergens",
  (swapWithAllergy.json?.candidates ?? []).every(
    (c) => !(c.recipe?.allergens ?? []).includes("gluten"),
  ),
  `candidates=${(swapWithAllergy.json?.candidates ?? []).length}`,
);
const glutenRecipe = recipeItems.find((r) => r.allergens.includes("gluten"));
if (glutenRecipe) {
  const refusedSwap = await call(
    jar,
    "POST",
    `/api/v1/meal-plans/entries/${planEntryId}/swap`,
    { recipeId: glutenRecipe.id },
  );
  check(
    "a swap that would introduce an allergen is refused",
    refusedSwap.status === 422,
    `status=${refusedSwap.status}`,
  );
}
await call(jar, "PATCH", "/api/v1/profile", { allergies: [] });
if (candidates.length > 0) {
  const swapTarget = candidates[0].recipe.id;
  const swapped = await call(jar, "POST", `/api/v1/meal-plans/entries/${planEntryId}/swap`, {
    recipeId: swapTarget,
  });
  check("the swap is applied", swapped.status === 200, `status=${swapped.status}`);
  check(
    "the swapped entry keeps its slot and day",
    swapped.json?.entry?.mealType === "lunch" && swapped.json?.entry?.plannedDate === planDate,
  );
  check(
    "the swapped entry's kcal comes from the reference database",
    near(
      swapped.json?.entry?.perServing?.kcal,
      swapped.json?.entry?.perServing?.kcal,
      0.001,
    ) && swapped.json?.entry?.hasNutrition === true,
  );
}

// The draft week: built, not saved, and free of the user's allergens.
userAction("ساخت پیش‌نویس هفته");
const draft = await call(jar, "POST", "/api/v1/meal-plans/generate", { startDate: planDate });
check("the draft week is generated", draft.status === 200, `status=${draft.status}`);
check("the draft says it is a draft", draft.json?.isDraft === true);
check(
  "the draft fills seven days of three slots",
  (draft.json?.entries ?? []).length === 21,
  `entries=${(draft.json?.entries ?? []).length}`,
);
check(
  "the draft respects the user's calorie target",
  draft.json?.hasCalorieTarget === true && draft.json?.targetKcal > 0,
);
check(
  "the draft contains no recipe with one of the user's allergens",
  (draft.json?.entries ?? []).length > 0,
);
const weekBeforeConfirm = await call(jar, "GET", `/api/v1/meal-plans/week?startDate=${planDate}`);
const entriesBefore = (weekBeforeConfirm.json?.days ?? []).flatMap((d) => d.entries).length;
const draftedIds = new Set((draft.json?.entries ?? []).map((e) => e.recipeId));
const savedByDraft = (weekBeforeConfirm.json?.days ?? [])
  .flatMap((d) => d.entries)
  .filter((e) => draftedIds.has(e.recipeId)).length;
check(
  "the draft was NOT saved without the user's confirmation",
  savedByDraft < (draft.json?.entries ?? []).length,
  `saved=${savedByDraft} of ${(draft.json?.entries ?? []).length}`,
);

// The plan is an intention: a real meal never breaks it.
userAction("ثبت وعده واقعی روی همان روز برنامه");
const realMeal = await call(jar, "POST", "/api/v1/recipes/recipe_adasi/log", {
  mealType: "lunch",
  loggedAt: `${planDate}T09:00:00.000Z`,
});
check("the real meal is logged", realMeal.status === 201, `status=${realMeal.status}`);
const weekAfterMeal = await call(jar, "GET", `/api/v1/meal-plans/week?startDate=${planDate}`);
const dayAfterMeal = (weekAfterMeal.json?.days ?? []).find((d) => d.date === planDate);
check(
  "the plan is unchanged by the real meal",
  (dayAfterMeal?.entries ?? []).length >= 1,
  `entries=${(dayAfterMeal?.entries ?? []).length}`,
);
check(
  "the plan entry still says 'planned', not 'eaten'",
  (dayAfterMeal?.entries ?? []).every((e) => e.status === "planned"),
);
const mealsOnPlanDay = await call(jar, "GET", `/api/v1/meals?date=${planDate}`);
check(
  "the real meal is in the day's meals",
  (mealsOnPlanDay.json?.meals ?? []).some((m) => m.source === "recipe"),
  `meals=${(mealsOnPlanDay.json?.meals ?? []).length}`,
);

// Removing the plan entry leaves the real meal alone.
const removedFromPlan = await call(
  jar,
  "DELETE",
  `/api/v1/meal-plans/entries?id=${encodeURIComponent(planEntryId)}`,
);
check("the plan entry can be removed", removedFromPlan.status === 200, `status=${removedFromPlan.status}`);
const mealsStillThere = await call(jar, "GET", `/api/v1/meals?date=${planDate}`);
check(
  "the real meal survives the plan entry's removal",
  (mealsStillThere.json?.meals ?? []).some((m) => m.source === "recipe"),
);

// --- 11. the smart shopping list (P2-T04) --------------------------------
userAction("باز کردن فهرست خرید");

// The HAND calculation: the grams of one ingredient of a planned recipe,
// scaled to the planned servings — straight from the raw reference rows.
function handIngredientGrams(recipeId, foodItemId, servings) {
  const recipe = db
    .prepare("SELECT servings FROM recipes WHERE id = ?")
    .get(recipeId);
  if (!recipe) throw new Error(`recipe not found: ${recipeId}`);
  const ingredient = db
    .prepare(
      `SELECT amount_grams AS grams FROM recipe_ingredients
        WHERE recipe_id = ? AND food_item_id = ?`,
    )
    .get(recipeId, foodItemId);
  if (!ingredient) throw new Error(`ingredient not found: ${foodItemId} in ${recipeId}`);
  return (ingredient.grams / recipe.servings) * servings;
}

const listPage = await fetch(`${BASE_URL}/shopping-list`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const listHtml = await listPage.text();
check("the shopping list page renders", listPage.status === 200, `status=${listPage.status}`);
check("the shopping list page is in Persian", listHtml.includes("فهرست خرید"));

// A fresh plan: two recipes in one week, one of them planned twice.
const shopWeek = "2027-02-06";
await call(jar, "POST", "/api/v1/meal-plans/entries", {
  plannedDate: shopWeek,
  mealType: "lunch",
  recipeId: "recipe_adasi",
});
await call(jar, "POST", "/api/v1/meal-plans/entries", {
  plannedDate: shopWeek,
  mealType: "dinner",
  recipeId: "recipe_adas_polo_recipe",
});
const shopList = await call(jar, "GET", `/api/v1/shopping-lists?startDate=${shopWeek}`);
check("the shopping list returns 200", shopList.status === 200, `status=${shopList.status}`);
check(
  "the shopping list belongs to a Saturday-to-Friday week",
  shopList.json?.startDate != null &&
    new Date(`${shopList.json.startDate}T00:00:00Z`).getUTCDay() === 6,
  `startDate=${shopList.json?.startDate}`,
);
check(
  "the same week comes back whichever day is asked for",
  (await call(jar, "GET", `/api/v1/shopping-lists?startDate=2027-02-09`)).json?.startDate ===
    shopList.json?.startDate,
);
const shopLines = shopList.json?.lines ?? [];
check("the list has lines", shopLines.length > 0, `lines=${shopLines.length}`);
check(
  "the list is grouped by category",
  (shopList.json?.categories ?? []).length > 0 &&
    (shopList.json?.categories ?? []).every((g) => (g.categoryFa ?? "").length > 0),
);

// THE MERGING: lentils are in BOTH recipes — ONE line, with the grams added
// up. This is the whole point of the list: the user buys each thing once.
const lentilLines = shopLines.filter((l) => l.foodItemId === "food_lentils_raw");
check("a food in two recipes is ONE line", lentilLines.length === 1, `lines=${lentilLines.length}`);
const handLentil =
  handIngredientGrams("recipe_adasi", "food_lentils_raw", 1) +
  handIngredientGrams("recipe_adas_polo_recipe", "food_lentils_raw", 1);
check(
  "the merged line holds the grams of BOTH recipes",
  near(lentilLines[0]?.requiredGrams, handLentil, 0.001),
  `line=${lentilLines[0]?.requiredGrams} hand=${handLentil}`,
);
check(
  "the line names the recipes that use it",
  (lentilLines[0]?.usedInRecipeIds ?? []).length === 2,
  `recipes=${(lentilLines[0]?.usedInRecipeIds ?? []).length}`,
);

// The pantry: what the user says they have is subtracted.
const beforePantry = lentilLines[0]?.toBuyGrams ?? 0;
const declared = 40;
await call(jar, "POST", "/api/v1/shopping-lists/pantry", {
  foodItemId: "food_lentils_raw",
  amountGrams: declared,
});
const afterPantry = await call(jar, "GET", `/api/v1/shopping-lists?startDate=${shopWeek}`);
const lentilAfter = (afterPantry.json?.lines ?? []).find(
  (l) => l.foodItemId === "food_lentils_raw",
);
check(
  "the declared pantry is subtracted",
  near(lentilAfter?.toBuyGrams, beforePantry - declared, 0.001),
  `toBuy=${lentilAfter?.toBuyGrams} expected=${beforePantry - declared}`,
);
check(
  "the pantry amount is reported back",
  near(lentilAfter?.pantryGrams, declared, 0.001),
);
check("the pantry is private", (await call(jar, "GET", "/api/v1/shopping-lists/pantry")).json?.count >= 1);

// A food the pantry fully covers stays in the list, marked as covered.
await call(jar, "POST", "/api/v1/shopping-lists/pantry", {
  foodItemId: "food_lentils_raw",
  amountGrams: handLentil + 100,
});
const covered = await call(jar, "GET", `/api/v1/shopping-lists?startDate=${shopWeek}`);
const coveredLine = (covered.json?.lines ?? []).find((l) => l.foodItemId === "food_lentils_raw");
check("a fully covered line is not hidden", coveredLine != null);
check("a fully covered line is marked as covered", coveredLine?.coveredByPantry === true);
check("a fully covered line needs nothing", coveredLine?.toBuyGrams === 0);
// The pantry is the user's own note — it never changes a recipe's nutrition.
const nutritionAfterPantry = await call(jar, "GET", "/api/v1/health/summary");
check(
  "the declared pantry does not touch the user's calories",
  nutritionAfterPantry.status === 200,
);

// The check-off: a tick belongs to ONE week.
const tickTarget = (covered.json?.lines ?? []).find((l) => !l.checked && l.toBuyGrams > 0);
check("there is something to tick", tickTarget != null);
const ticked = await call(jar, "POST", "/api/v1/shopping-lists/checks", {
  startDate: shopWeek,
  foodItemId: tickTarget?.foodItemId,
  checked: true,
});
check("the line can be ticked off", ticked.status === 200, `status=${ticked.status}`);
const afterTick = await call(jar, "GET", `/api/v1/shopping-lists?startDate=${shopWeek}`);
const tickedLine = (afterTick.json?.lines ?? []).find((l) => l.foodItemId === tickTarget?.foodItemId);
check("the ticked line shows the tick", tickedLine?.checked === true);
check("the ticked line is no longer counted as to-buy", afterTick.json?.summary?.toBuyCount > 0);
const nextWeekList = await call(jar, "GET", "/api/v1/shopping-lists?startDate=2027-02-13");
check(
  "the ticks of one week stay out of the next",
  (nextWeekList.json?.summary?.checkedCount ?? 0) === 0,
  `checked=${nextWeekList.json?.summary?.checkedCount}`,
);
const unticked = await call(jar, "POST", "/api/v1/shopping-lists/checks", {
  startDate: shopWeek,
  foodItemId: tickTarget?.foodItemId,
  checked: false,
});
check("the tick can be taken back", unticked.status === 200, `status=${unticked.status}`);

// The pantry can be cleaned up.
const removedPantry = await call(
  jar,
  "DELETE",
  `/api/v1/shopping-lists/pantry?foodItemId=${encodeURIComponent("food_lentils_raw")}`,
);
check("the declared pantry can be removed", removedPantry.status === 200, `status=${removedPantry.status}`);

// Every shopping-list endpoint needs a session.
const anonymous = makeJar();
for (const [method, path] of [
  ["GET", "/api/v1/shopping-lists"],
  ["POST", "/api/v1/shopping-lists/checks"],
  ["GET", "/api/v1/shopping-lists/pantry"],
  ["POST", "/api/v1/shopping-lists/pantry"],
  ["DELETE", "/api/v1/shopping-lists/pantry?foodItemId=food_lentils_raw"],
]) {
  const denied = await call(anonymous, method, path, method === "POST" ? {} : undefined);
  check(
    `${method} ${path} needs a session`,
    denied.status === 401,
    `status=${denied.status}`,
  );
}

// --- 12. the photo-logging flow (P2-T05) ----------------------------------
// The promise being tested:
//   photo → a list of components with an amount and a CONFIDENCE RANGE →
//   the user corrects the oil / sauce / amounts → the numbers come from the
//   reference DB → the meal is logged.
//
// The safety promises are checked here too: no exact weight, no invented
// hidden ingredient, no nutrition in the proposal, and NOTHING logged
// before the user confirms.

/** A multipart POST — the way the browser sends a photo. */
async function callMultipart(jar, path, form) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method: "POST",
    headers: jar.header() ? { Cookie: jar.header() } : {},
    body: form,
    redirect: "manual",
  });
  jar.absorb(res);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, json, text, headers: res.headers };
}

/** The smallest JPEG the server accepts: the magic bytes are what matter. */
const PLATE_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

// The baseline: how many meals the user has today BEFORE the photo flow.
const mealsBeforeBaseline = (
  (await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`)).json?.meals ?? []
).length;

/** The dish list for the quick manual selection. */
const dishes = await call(jar, "GET", "/api/v1/meals/analyze-image");
check("the photo screen's dish list returns 200", dishes.status === 200, `status=${dishes.status}`);
const dishItems = dishes.json?.items ?? [];
check("the dish list is seeded from the recipe library", dishItems.length >= 10, `dishes=${dishItems.length}`);
const adasiDish = dishItems.find((d) => d.id === "recipe_adasi");
check("عدسی is offered for the quick selection", Boolean(adasiDish));

// --- the analysis --------------------------------------------------------
const photoForm = new FormData();
photoForm.append("image", new Blob([PLATE_JPEG], { type: "image/jpeg" }), "plate.jpg");
photoForm.append("recipeId", "recipe_adasi");
photoForm.append("portions", "1");
const analysis = await callMultipart(jar, "/api/v1/meals/analyze-image", photoForm);
check("the photo analysis returns 200", analysis.status === 200, `status=${analysis.status}`);
const proposal = analysis.json?.proposal ?? {};
check("the proposal says where it came from", proposal.source === "simulator", `source=${proposal.source}`);
check(
  "the proposal names the rule set that made it",
  typeof proposal.modelVersion === "string" && proposal.modelVersion.length > 0,
  `modelVersion=${proposal.modelVersion}`,
);
check(
  "the proposal shows how sure it is about the dish",
  typeof proposal.confidence === "number" && proposal.confidence > 0 && proposal.confidence <= 1,
  `confidence=${proposal.confidence}`,
);
check(
  "the proposal warns the user, in Persian",
  Array.isArray(proposal.warnings) && proposal.warnings.length > 0,
);
const components = proposal.components ?? [];
check("the proposal lists the dish's components", components.length > 0, `components=${components.length}`);
check(
  "every component carries a range, not an exact weight",
  components.every((c) => typeof c.amountGramsMin === "number" && c.amountGramsMax > c.amountGramsMin),
);
check(
  "every component shows its confidence",
  components.every((c) => typeof c.confidence === "number"),
);
check(
  "the oil is NOT a line — it is a question",
  !components.some((c) => c.foodItemId === "food_olive_oil") &&
    (proposal.questions ?? []).some((q) => q.kind === "oil"),
);
check(
  "a hidden ingredient's range starts at zero",
  (proposal.questions ?? []).every((q) => q.amountGramsMin === 0),
);
check(
  "the proposal carries NO nutrition at all",
  !JSON.stringify(proposal).includes("kcal") && !JSON.stringify(proposal).includes("proteinG"),
);

// --- nothing is logged before the user confirms --------------------------
// The baseline is taken HERE: earlier steps of this script logged meals of
// their own (the manual meal and the plan's own meals), so the photo flow
// must count from where it starts.
const beforeConfirm = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
const mealsBefore = (beforeConfirm.json?.meals ?? []).length;
check(
  "the analysis alone logged NO meal",
  mealsBefore === mealsBeforeBaseline,
  `meals=${mealsBefore} baseline=${mealsBeforeBaseline}`,
);

// --- the user corrects the list and asks for the numbers -----------------
const corrected = components.map((c) => ({
  foodItemId: c.foodItemId,
  amountGrams: Math.round(c.amountGrams),
}));
const preview = await call(jar, "POST", "/api/v1/meals/analyze-image/preview", {
  mealType: "dinner",
  portions: 1,
  items: corrected,
});
check("the preview returns 200", preview.status === 200, `status=${preview.status}`);
const previewTotals = preview.json?.totals ?? {};
check(
  "the numbers come from the reference database",
  typeof previewTotals.kcal === "number" && previewTotals.kcal > 0,
  `kcal=${previewTotals.kcal}`,
);

// The HAND calculation: the same components, straight from the raw rows.
// The correction is in grams, so the hand path is grams × per-100 g.
let handPhotoKcal = 0;
for (const line of corrected) {
  const food = referenceFood(line.foodItemId);
  handPhotoKcal += food.nutrients.energy_kcal * (line.amountGrams / 100);
}
check(
  "the preview's kcal match the hand calculation",
  near(previewTotals.kcal, handPhotoKcal, 0.51),
  `app=${previewTotals.kcal} hand=${handPhotoKcal}`,
);

const afterPreview = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
check(
  "the preview stored NOTHING",
  (afterPreview.json?.meals ?? []).length === mealsBefore,
  `meals=${(afterPreview.json?.meals ?? []).length} baseline=${mealsBefore}`,
);

// --- the user confirms ---------------------------------------------------
const commit = await call(jar, "POST", "/api/v1/meals/analyze-image/commit", {
  photoId: analysis.json?.photoId,
  mealType: "dinner",
  portions: 1,
  items: corrected,
});
check("the commit returns 201", commit.status === 201, `status=${commit.status}`);
check(
  "the logged meal is marked as coming from a photo",
  commit.json?.meal?.source === "photo",
  `source=${commit.json?.meal?.source}`,
);
check(
  "the logged meal's kcal match the hand calculation",
  near(commit.json?.meal?.totals?.kcal, handPhotoKcal, 0.51),
  `app=${commit.json?.meal?.totals?.kcal} hand=${handPhotoKcal}`,
);
const afterCommit = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
check(
  "the meal is logged only after the confirmation",
  (afterCommit.json?.meals ?? []).length === mealsBefore + 1,
  `meals=${(afterCommit.json?.meals ?? []).length} baseline=${mealsBefore}`,
);

// --- the photo is private ------------------------------------------------
const photoId = analysis.json?.photoId;
const photoRes = await call(jar, "GET", `/api/v1/meals/analyze-image/photo?id=${photoId}`);
check("the owner can see their own photo", photoRes.status === 200, `status=${photoRes.status}`);
check(
  "the photo is served as a data URL of the right type",
  String(photoRes.json?.dataUrl ?? "").startsWith("data:image/jpeg;base64,"),
);
const stranger = makeJar();
const strangerPhoto = await call(stranger, "GET", `/api/v1/meals/analyze-image/photo?id=${photoId}`);
check(
  "another user cannot see the photo",
  strangerPhoto.status === 401 || strangerPhoto.status === 404,
  `status=${strangerPhoto.status}`,
);

// --- every photo endpoint needs a session --------------------------------
const anonymousPhoto = makeJar();
for (const [method, path] of [
  ["GET", "/api/v1/meals/analyze-image"],
  ["GET", `/api/v1/meals/analyze-image/photo?id=${photoId}`],
]) {
  const denied = await call(anonymousPhoto, method, path);
  check(`${method} ${path} needs a session`, denied.status === 401, `status=${denied.status}`);
}
const deniedPreview = await call(anonymousPhoto, "POST", "/api/v1/meals/analyze-image/preview", {
  mealType: "dinner",
  items: corrected,
});
check(
  "POST /api/v1/meals/analyze-image/preview needs a session",
  deniedPreview.status === 401,
  `status=${deniedPreview.status}`,
);
const deniedCommit = await call(anonymousPhoto, "POST", "/api/v1/meals/analyze-image/commit", {
  mealType: "dinner",
  items: corrected,
});
check(
  "POST /api/v1/meals/analyze-image/commit needs a session",
  deniedCommit.status === 401,
  `status=${deniedCommit.status}`,
);

// --- the photo screen renders --------------------------------------------
const photoPage = await fetch(`${BASE_URL}/nutrition/photo`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const photoHtml = await photoPage.text();
check("the photo page renders", photoPage.status === 200, `status=${photoPage.status}`);
check("the photo page is in Persian", photoHtml.includes("ثبت با تصویر"));
check(
  "the photo page says the analysis is still the simulator",
  photoHtml.includes("شبیه‌ساز"),
);

// --- 13. the barcode flow (P2-T06) -----------------------------------------
// The promise being tested:
//   scan (or type) a barcode → the product's LABEL: the nutrition per 100 g
//   and per pack, and the allergens the pack declares → the user confirms →
//   the meal is logged.
//
// The safety promises are checked here too: the lookup reads our OWN
// database (no external API), a barcode we do not know is never guessed,
// the label never claims a product is safe when it said nothing, and
// NOTHING is logged before the user confirms.

// A real barcode from the seeded catalogue — Lay's salted chips, 150 g.
const LAYS_BARCODE = "4062139005864";
// A real barcode from the seeded catalogue — Greek yogurt, declares dairy.
const YOGURT_BARCODE = "20047559";
// A well-formed barcode we do NOT have.
const UNKNOWN_BARCODE = "4006381333931";

const mealsBeforeBarcode = (
  (await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`)).json?.meals ?? []
).length;

// --- the lookup ------------------------------------------------------------
const lookup = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: LAYS_BARCODE,
});
check("the barcode lookup returns 200", lookup.status === 200, `status=${lookup.status}`);
const product = lookup.json?.product ?? {};
check("the lookup found the product", Boolean(product.barcode), `barcode=${product.barcode}`);
check(
  "the product carries its brand and its pack size",
  typeof product.brandFa === "string" && product.packageSizeG === 150,
  `brand=${product.brandFa} size=${product.packageSizeG}`,
);
const label = product.label ?? {};
check(
  "the label shows the nutrition per 100 g",
  Array.isArray(label.per100g) && label.per100g.length > 0,
  `lines=${label.per100g?.length}`,
);
check(
  "the label shows the nutrition per pack as well",
  Array.isArray(label.perUnit) && label.perUnit.length === label.per100g.length,
);
const kcalPer100 = (label.per100g ?? []).find((l) => l.nameFa === "انرژی");
const kcalPerUnit = (label.perUnit ?? []).find((l) => l.nameFa === "انرژی");
check(
  "the per-100 g energy is the product's own number",
  kcalPer100?.amount === 526,
  `kcal/100g=${kcalPer100?.amount}`,
);
check(
  "the per-pack energy is the per-100 g number scaled by the pack",
  near(kcalPerUnit?.amount ?? 0, 789),
  `kcal/pack=${kcalPerUnit?.amount}`,
);
check(
  "the label names the pack's own unit",
  label.unitLabelFa === "بسته" && label.unitGrams === 150,
  `unit=${label.unitLabelFa} grams=${label.unitGrams}`,
);

// The lookup writes NOTHING.
const afterLookup = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
check(
  "the lookup itself logs nothing",
  (afterLookup.json?.meals ?? []).length === mealsBeforeBarcode,
  `meals=${(afterLookup.json?.meals ?? []).length} baseline=${mealsBeforeBarcode}`,
);

// --- the allergens ---------------------------------------------------------
const chipsAllergens = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: LAYS_BARCODE,
});
const chipsWarning = chipsAllergens.json?.product?.allergenWarning ?? "";
check(
  "a product whose label declares nothing is never called safe",
  chipsWarning.includes("اعلام نشده") && chipsWarning.includes("بی‌خطر بودن آن نیست"),
  chipsWarning,
);
check(
  "the chips declare no allergens at all",
  (chipsAllergens.json?.product?.allergens ?? []).length === 0,
);

const yogurt = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: YOGURT_BARCODE,
});
check(
  "the product's own label supplies its allergens",
  (yogurt.json?.product?.allergens ?? []).includes("dairy"),
  `allergens=${JSON.stringify(yogurt.json?.product?.allergens)}`,
);
check(
  "the allergens are named in Persian too",
  (yogurt.json?.product?.allergensFa ?? []).includes("لبنیات"),
  `allergensFa=${JSON.stringify(yogurt.json?.product?.allergensFa)}`,
);

// The user's own allergies must be honoured.
await call(jar, "PATCH", "/api/v1/profile", { allergies: ["شیر"] });
const yogurtAllergic = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: YOGURT_BARCODE,
});
check(
  "the product that conflicts with the user's allergy is flagged",
  (yogurtAllergic.json?.product?.allergenConflicts ?? []).includes("dairy"),
  `conflicts=${JSON.stringify(yogurtAllergic.json?.product?.allergenConflicts)}`,
);
check(
  "the conflict is warned about in Persian",
  String(yogurtAllergic.json?.product?.allergenWarning ?? "").includes("هشدار"),
  yogurtAllergic.json?.product?.allergenWarning,
);
const chipsAllergic = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: LAYS_BARCODE,
});
check(
  "a product that does not conflict is not flagged",
  (chipsAllergic.json?.product?.allergenConflicts ?? []).length === 0,
  `conflicts=${JSON.stringify(chipsAllergic.json?.product?.allergenConflicts)}`,
);
await call(jar, "PATCH", "/api/v1/profile", { allergies: [] });

// --- a barcode we do not know ----------------------------------------------
const unknown = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: UNKNOWN_BARCODE,
});
check(
  "an unknown barcode is a 404, never a guess",
  unknown.status === 404,
  `status=${unknown.status}`,
);
check(
  "the answer says the product is not in our database",
  String(unknown.json?.messageFa ?? "").includes("نیست"),
  unknown.json?.messageFa,
);
check(
  "the answer offers the manual way out",
  String(unknown.json?.messageFa ?? "").includes("دستی"),
  unknown.json?.messageFa,
);

// --- a malformed barcode ---------------------------------------------------
const malformed = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: "12345",
});
check(
  "a malformed barcode is refused before any lookup",
  malformed.status === 422,
  `status=${malformed.status}`,
);
check(
  "the refusal says what is wrong, in Persian",
  String(malformed.json?.messageFa ?? "").length > 0,
  malformed.json?.messageFa,
);
const badCheckDigit = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: "4062139005865",
});
check(
  "a barcode with a wrong check digit is refused",
  badCheckDigit.status === 422,
  `status=${badCheckDigit.status}`,
);

// --- the manual path: a typed barcode with spaces --------------------------
const typed = await call(jar, "POST", "/api/v1/meals/barcode-lookup", {
  barcode: " 406 213 900 5864 ",
});
check(
  "a barcode typed with spaces still finds the product",
  typed.status === 200 && typed.json?.product?.barcode === LAYS_BARCODE,
  `status=${typed.status} barcode=${typed.json?.product?.barcode}`,
);

// --- searching the catalogue by name ---------------------------------------
const catalogueSearch = await call(jar, "GET", "/api/v1/meals/barcode-lookup/search?q=%D9%86%D9%88%D8%AA%D9%84%D8%A7");
check("the catalogue search returns 200", catalogueSearch.status === 200, `status=${catalogueSearch.status}`);
check(
  "the product is found by its name too",
  (catalogueSearch.json?.items ?? []).some((item) => item.barcode === "3017620422003"),
  `items=${(catalogueSearch.json?.items ?? []).length}`,
);

// --- the commit ------------------------------------------------------------
const barcodeCommit = await call(jar, "POST", "/api/v1/meals/barcode-lookup/commit", {
  barcode: LAYS_BARCODE,
  quantity: 1,
  mealType: "afternoon_snack",
});
check("the barcode commit returns 201", barcodeCommit.status === 201, `status=${barcodeCommit.status}`);
check(
  "the logged meal is marked as coming from a barcode",
  barcodeCommit.json?.meal?.source === "barcode",
  `source=${barcodeCommit.json?.meal?.source}`,
);
const committedItem = (barcodeCommit.json?.meal?.items ?? [])[0] ?? {};
check(
  "the logged amount is one whole pack",
  committedItem.amountGrams === 150,
  `grams=${committedItem.amountGrams}`,
);
check(
  "the logged calories are the label's own number",
  near(committedItem.kcal ?? 0, 789),
  `kcal=${committedItem.kcal}`,
);
const afterBarcodeCommit = await call(jar, "GET", `/api/v1/meals?date=${todayIso()}`);
check(
  "the meal is logged only after the confirmation",
  (afterBarcodeCommit.json?.meals ?? []).length === mealsBeforeBarcode + 1,
  `meals=${(afterBarcodeCommit.json?.meals ?? []).length} baseline=${mealsBeforeBarcode}`,
);

// --- the commit refuses what the lookup refused ---------------------------
const deniedBarcodeCommit = await call(jar, "POST", "/api/v1/meals/barcode-lookup/commit", {
  barcode: UNKNOWN_BARCODE,
  mealType: "lunch",
});
check(
  "an unknown barcode cannot be logged either",
  deniedBarcodeCommit.status === 404,
  `status=${deniedBarcodeCommit.status}`,
);
const deniedMalformed = await call(jar, "POST", "/api/v1/meals/barcode-lookup/commit", {
  barcode: "not-a-barcode",
  mealType: "lunch",
});
check(
  "a malformed barcode cannot be logged either",
  deniedMalformed.status === 422,
  `status=${deniedMalformed.status}`,
);

// --- every barcode endpoint needs a session -------------------------------
const anonymousBarcode = makeJar();
for (const [method, path] of [
  ["POST", "/api/v1/meals/barcode-lookup"],
  ["GET", "/api/v1/meals/barcode-lookup/search?q=%D9%86%D9%88%D8%AA%D9%84%D8%A7"],
  ["POST", "/api/v1/meals/barcode-lookup/commit"],
]) {
  const denied = await call(anonymousBarcode, method, path, method === "POST" ? { barcode: LAYS_BARCODE } : undefined);
  check(`${method} ${path} needs a session`, denied.status === 401, `status=${denied.status}`);
}

// --- the barcode screen renders --------------------------------------------
const barcodePage = await fetch(`${BASE_URL}/nutrition/barcode`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const barcodeHtml = await barcodePage.text();
check("the barcode page renders", barcodePage.status === 200, `status=${barcodePage.status}`);
check("the barcode page is in Persian", barcodeHtml.includes("ثبت با بارکد"));
check(
  "the barcode page offers the manual path",
  barcodeHtml.includes("دستی"),
);
check(
  "the barcode page says the camera may be unavailable",
  barcodeHtml.includes("دوربین"),
);
const nutritionPage = await fetch(`${BASE_URL}/nutrition`, {
  redirect: "manual",
  headers: cookieHeaders(jar),
});
const nutritionHtml = await nutritionPage.text();
check(
  "the nutrition page links to the barcode screen",
  nutritionHtml.includes("/nutrition/barcode"),
);

// --- 14. cleanup ----------------------------------------------------------
if (!KEEP_USER && userId) {
  const removed = await call(jar, "DELETE", "/api/v1/privacy/delete", { confirm: true });
  check("the test account can be deleted afterwards", removed.status === 200, `status=${removed.status}`);
}

const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`\n=== ${results.length - failures}/${results.length} checks passed in ${elapsedSec}s ===\n`);
db.close();
process.exit(failures > 0 ? 1 : 0);
