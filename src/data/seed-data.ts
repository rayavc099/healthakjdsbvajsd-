/**
 * Reference seed data (ids are stable slugs so re-running the seed is idempotent).
 * Permission matrix below is the INITIAL matrix; admins can edit role→permission
 * mapping later from the Super Admin panel (P6) without code changes.
 */

export const SOURCES = [
  { id: "src_usda", key: "usda", nameFa: "FoodData Central وزارت کشاورزی آمریکا", nameEn: "USDA FoodData Central", license: "CC0", attributionRequired: false, homepageUrl: "https://fdc.nal.usda.gov/", isActive: true },
  { id: "src_openfoodfacts", key: "openfoodfacts", nameFa: "Open Food Facts (محصولات بسته‌بندی)", nameEn: "Open Food Facts", license: "ODbL", attributionRequired: true, homepageUrl: "https://world.openfoodfacts.org/", isActive: true },
  { id: "src_internal_ir", key: "internal_ir", nameFa: "پایگاه داخلی غذاهای ایرانی", nameEn: "Internal Iranian Foods DB", license: "proprietary", attributionRequired: false, homepageUrl: null, isActive: true },
  { id: "src_user", key: "user", nameFa: "غذای ثبت‌شده توسط کاربر", nameEn: "User-entered food", license: "user", attributionRequired: false, homepageUrl: null, isActive: true },
] as const;

export const PERMISSIONS = [
  { id: "perm_users_view", key: "users.view", description: "مشاهده فهرست کاربران" },
  { id: "perm_users_manage", key: "users.manage", description: "تعلیق/فعال‌سازی/تغییر پلن کاربر" },
  { id: "perm_foods_view", key: "foods.view", description: "مشاهده غذاها" },
  { id: "perm_foods_edit", key: "foods.edit", description: "ویرایش/افزودن غذا" },
  { id: "perm_foods_verify", key: "foods.verify", description: "تأیید داده غذایی (Nutrition Editor)" },
  { id: "perm_recipes_edit", key: "recipes.edit", description: "مدیریت رسپی‌ها" },
  { id: "perm_exercises_edit", key: "exercises.edit", description: "مدیریت حرکات و برنامه‌ها (Fitness Editor)" },
  { id: "perm_ai_manage", key: "ai.manage", description: "مدیریت مدل‌ها، Kill Switch و سقف مصرف" },
  { id: "perm_ai_keys", key: "ai.keys.manage", description: "مدیریت کلیدهای API هوش مصنوعی (فقط سرور)" },
  { id: "perm_plans_manage", key: "plans.manage", description: "مدیریت پلن‌ها، قیمت و محدودیت‌ها" },
  { id: "perm_finance_view", key: "finance.view", description: "مشاهده گزارش مالی" },
  { id: "perm_notifications_manage", key: "notifications.manage", description: "ارسال اعلان‌ها" },
  { id: "perm_content_manage", key: "content.manage", description: "مدیریت محتوا و صفحات" },
  { id: "perm_analytics_view", key: "analytics.view", description: "مشاهده شاخص‌های محصول" },
  { id: "perm_security_audit", key: "security.audit.view", description: "مشاهده لاگ امنیتی و دسترسی‌ها" },
  { id: "perm_qc_view", key: "qc.view", description: "پنل کنترل کیفیت" },
] as const;

export const ROLES = [
  { id: "role_super_admin", key: "super_admin", nameFa: "مدیر ارشد سیستم", description: "دسترسی کامل", isSystem: true },
  { id: "role_admin", key: "admin", nameFa: "مدیر سیستم", description: "مدیریت عمومی (بدون کلید AI و مالی)", isSystem: true },
  { id: "role_support", key: "support", nameFa: "پشتیبانی", description: "پشتیبانی کاربران", isSystem: true },
  { id: "role_nutrition_editor", key: "nutrition_editor", nameFa: "ویراستار تغذیه", description: "تأیید و ویرایش غذاها و رسپی‌ها", isSystem: true },
  { id: "role_fitness_editor", key: "fitness_editor", nameFa: "ویراستار ورزش", description: "مدیریت حرکات و برنامه‌ها", isSystem: true },
  { id: "role_finance_manager", key: "finance_manager", nameFa: "مدیر مالی", description: "گزارش مالی و پرداخت‌ها", isSystem: true },
  { id: "role_ai_manager", key: "ai_manager", nameFa: "مدیر هوش مصنوعی", description: "مدل‌ها، هزینه و Kill Switch", isSystem: true },
  { id: "role_analyst", key: "analyst", nameFa: "تحلیلگر", description: "گزارش‌های آماری", isSystem: true },
  { id: "role_security_auditor", key: "security_auditor", nameFa: "بازرس امنیتی", description: "فقط مشاهده لاگ‌های امنیتی", isSystem: true },
] as const;

const ALL = PERMISSIONS.map((p) => p.key);

export const ROLE_PERMISSIONS: Record<string, string[]> = {
  super_admin: [...ALL],
  admin: ALL.filter((k) => k !== "ai.keys.manage" && k !== "finance.view" && k !== "security.audit.view"),
  support: ["users.view", "users.manage"],
  nutrition_editor: ["foods.view", "foods.edit", "foods.verify", "recipes.edit", "content.manage", "qc.view"],
  fitness_editor: ["exercises.edit", "content.manage", "qc.view"],
  finance_manager: ["finance.view", "plans.manage", "users.view"],
  ai_manager: ["ai.manage", "ai.keys.manage", "qc.view", "analytics.view"],
  analyst: ["analytics.view", "users.view"],
  security_auditor: ["security.audit.view"],
};

/**
 * Plans per spec section 12. Prices stay null until Gate G3 (pricing decision).
 * limitsJson is admin-editable; keys are enforced in P7.
 */
export const PLANS = [
  {
    id: "plan_free", key: "free", nameFa: "رایگان", priceMonthlyToman: null, priceYearlyToman: null, sortOrder: 0, isActive: true,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 0, aiRequestsPerDay: 10, mealPlansPerMonth: 0, workoutPlansPerMonth: 1, recipesAccess: "basic", advancedReports: false, shoppingList: false }),
  },
  {
    id: "plan_premium", key: "premium", nameFa: "پریمیوم", priceMonthlyToman: null, priceYearlyToman: null, sortOrder: 1, isActive: true,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 20, aiRequestsPerDay: 200, mealPlansPerMonth: 4, workoutPlansPerMonth: 4, recipesAccess: "all", advancedReports: true, shoppingList: true }),
  },
  {
    id: "plan_pro", key: "pro", nameFa: "پرو / حرفه‌ای", priceMonthlyToman: null, priceYearlyToman: null, sortOrder: 2, isActive: true,
    limitsJson: JSON.stringify({ photoAnalysesPerDay: 100, aiRequestsPerDay: 1000, mealPlansPerMonth: 12, workoutPlansPerMonth: 12, recipesAccess: "all", advancedReports: true, shoppingList: true, dataExport: true }),
  },
] as const;
