/**
 * Persian labels for the food database (P1-T04).
 * Categories, preparation methods, verification levels and units are shown to
 * the user in Persian; the raw values stay in English in the database.
 */

export const CATEGORY_LABELS_FA: Record<string, string> = {
  grain: "غلات و نان",
  meat: "گوشت و پروتئین",
  dairy: "لبنیات",
  legume: " حبوبات",
  vegetable: "سبزیجات",
  fruit: "میوه‌ها",
  nut: "آجیل و مغزها",
  oil: "روغن‌ها",
  drink: "نوشیدنی‌ها",
  prepared: "غذای آماده",
  restaurant: "رستوران",
  iranian: "غذای ایرانی",
  packaged: "بسته‌بندی",
  supplement: "مکمل",
};

export const PREPARATION_LABELS_FA: Record<string, string> = {
  raw: "خام",
  cooked: "پخته",
  boiled: "آب‌پز",
  grilled: "کبابی",
  fried: "سرخ‌شده",
  baked: "پخته در فر",
  steamed: "بخارپز",
  roasted: "برشته",
  mixed: "مخلوط",
  dried: "خشک‌شده",
  canned: "کنسرو",
  frozen: "منجمد",
  fresh: "تازه",
  pressed: "فشرده",
  popped: "پاپ‌شده",
};

export const VERIFICATION_LABELS_FA: Record<string, string> = {
  verified: "تأییدشده",
  estimated: "تخمینی",
  user_created: "ساخته‌شده توسط شما",
};

export const VERIFICATION_HINTS_FA: Record<string, string> = {
  verified: "مقدارها از مرجع استاندارد گرفته شده‌اند.",
  estimated: "مقدارها تخمینی‌اند و به دستور تهیه بستگی دارند.",
  user_created: "این غذا را خودتان ثبت کرده‌اید.",
};

export const CONFIDENCE_LABELS_FA: Record<string, string> = {
  high: "اطمینان بالا",
  medium: "اطمینان متوسط",
  low: "اطمینان پایین",
};

export const UNIT_LABELS_FA: Record<string, string> = {
  g: "گرم",
  kg: "کیلوگرم",
  ml: "میلی‌لیتر",
  cup: "لیوان",
  tbsp: "قاشق غذاخوری",
  tsp: "قاشق چای‌خوری",
  piece: "عدد",
  slice: "برش",
  palm: "کف دست",
  scoop: "پیمانه",
  serving: "پرس",
};

export function categoryLabelFa(category: string): string {
  return CATEGORY_LABELS_FA[category] ?? category;
}

export function preparationLabelFa(method: string): string {
  return PREPARATION_LABELS_FA[method] ?? method;
}

export function verificationLabelFa(status: string): string {
  return VERIFICATION_LABELS_FA[status] ?? status;
}

export function verificationHintFa(status: string): string {
  return VERIFICATION_HINTS_FA[status] ?? "";
}

export function unitLabelFa(unit: string): string {
  return UNIT_LABELS_FA[unit] ?? unit;
}

export function confidenceLabelFa(confidence: string): string {
  return CONFIDENCE_LABELS_FA[confidence] ?? confidence;
}

/** Nutrient labels (per 100 g) shown on the food detail page. */
export const NUTRIENT_LABELS_FA: Record<string, string> = {
  energy_kcal: "انرژی",
  protein_g: "پروتئین",
  carbs_g: "کربوهیدرات",
  fat_g: "چربی",
  fiber_g: "فیبر",
  sugar_g: "قند",
  saturated_fat_g: "چربی اشباع",
  sodium_mg: "سدیم",
  potassium_mg: "پتاسیم",
  calcium_mg: "کلسیم",
  iron_mg: "آهن",
  vitamin_c_mg: "ویتامین C",
};

export function nutrientLabelFa(key: string): string {
  return NUTRIENT_LABELS_FA[key] ?? key;
}
