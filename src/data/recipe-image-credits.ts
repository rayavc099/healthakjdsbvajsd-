/**
 * P2-T01 — recipe image attribution manifest.
 *
 * Every public recipe photo is either
 *   - a project-generated illustration (no third-party rights involved), or
 *   - a freely licensed photograph taken from Wikimedia Commons.
 *
 * For the second group the manifest below records, per image file:
 *   • the author / copyright holder,
 *   • the license and a link to the license text,
 *   • the source page on Wikimedia Commons,
 *   • the modification that was applied when the file was copied into
 *     `public/recipes/` (all images are resized and re-encoded as WebP).
 *
 * The manifest is the single source of truth: `public/recipes/ATTRIBUTION.md`
 * is rendered from it and `src/data/recipe-seed.test.ts` asserts that every
 * recipe image is covered by it.
 */

/** SPDX-style short identifiers for the licenses used by the recipe photos. */
export type RecipeImageLicense =
  | "CC0-1.0"
  | "CC-BY-2.0"
  | "CC-BY-4.0"
  | "CC-BY-SA-2.0"
  | "CC-BY-SA-3.0"
  | "CC-BY-SA-4.0"
  | "PublicDomain";

export interface RecipeImageCredit {
  /** File name inside `public/recipes/`. */
  file: string;
  /** What the picture shows. */
  title: string;
  /** Author / copyright holder (empty for project-generated artwork). */
  author: string;
  /** Short license identifier. */
  license: RecipeImageLicense;
  /** Canonical link to the license text. */
  licenseUrl: string;
  /** Where the original was published (Commons file page). */
  sourceUrl: string;
  /** How the file was changed when it was copied into the project. */
  modifications: string;
  /** `true` for artwork produced for this project. */
  projectGenerated: boolean;
}

const CC_BY_2_0 = "https://creativecommons.org/licenses/by/2.0/";
const CC_BY_4_0 = "https://creativecommons.org/licenses/by/4.0/";
const CC_BY_SA_2_0 = "https://creativecommons.org/licenses/by-sa/2.0/";
const CC_BY_SA_3_0 = "https://creativecommons.org/licenses/by-sa/3.0/";
const CC_BY_SA_4_0 = "https://creativecommons.org/licenses/by-sa/4.0/";
const CC0 = "https://creativecommons.org/publicdomain/zero/1.0/";
const PUBLIC_DOMAIN_MARK = "https://creativecommons.org/publicdomain/mark/1.0/";

/** Modification note shared by every Wikimedia Commons photo in the project. */
const RESIZED =
  "Resized to 1000x1000 px and re-encoded as WebP (quality 72, effort 6).";

export const RECIPE_IMAGE_CREDITS: RecipeImageCredit[] = [
  // ---------------------------------------------------------------- Persian
  {
    file: "zoolbia_bamieh.webp",
    title: "Zoolbia Bamieh (sweet rice fritters)",
    author: "Asadi",
    license: "PublicDomain",
    licenseUrl: PUBLIC_DOMAIN_MARK,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Zoolbia_Bamieh_(cropped).JPG",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "fesenjan.webp",
    title: "Khoresht-e fesenjan (Persian walnut and pomegranate stew)",
    author: "stringparts",
    license: "CC-BY-2.0",
    licenseUrl: CC_BY_2_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Khoresht-e_fesenjan.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "ghorme_sabzi.webp",
    title: "Ghormeh Sabzi (herb stew with diced liver)",
    author: "Amin Majidi",
    license: "CC0-1.0",
    licenseUrl: CC0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Ghormeh_Sabzi.JPG",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "baghali_polo.webp",
    title: "Baghali Polo (broad bean and dill rice)",
    author: "MRG90",
    license: "CC-BY-SA-3.0",
    licenseUrl: CC_BY_SA_3_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Baghali_Polo.png",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "adas_polo.webp",
    title: "Adas polo (lentil rice)",
    author: "MRG90",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Adas_polo.JPG",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "sholeh_zard.webp",
    title: "Shole zard (saffron rice pudding)",
    author: "Rezarad",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Shole-zrad-2014.JPG",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "sohan.webp",
    title: "Sohan (saffron and nut brittle)",
    author: "Mostafameraji",
    license: "CC0-1.0",
    licenseUrl: CC0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Sohan_(confectionery)_10.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "halva_majlesi.webp",
    title: "Persian halva (sesame and chickpea flour sweet)",
    author: "مانفی",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Persian_halva.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "khoresh_aloo_esfenaj.webp",
    title: "Khoresh aloo esfenaj (spinach and plum stew)",
    author: "Hamed Fazllollahi",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Spinach_&_plums.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "khoresh_mast.webp",
    title: "Khoresht mast (yoghurt and herb dip)",
    author: "Stolbovsky",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Khoresht_mast.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "khoresh_karafs.webp",
    title: "Making khoresh karafs (celery and herb stew)",
    author: "Roozitaa",
    license: "CC-BY-SA-3.0",
    licenseUrl: CC_BY_SA_3_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Making_Khoresh_karafs_1.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },

  // ------------------------------------------------------------- Salads etc.
  {
    file: "salad_fattoush.webp",
    title: "Fattoush mixed-salad",
    author: "Cyrus Roopers / Arousing Appetites",
    license: "CC-BY-SA-3.0",
    licenseUrl: CC_BY_SA_3_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Fattoush_mixed-salad.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "salad_mast_khiar.webp",
    title: "Mast va khiar (yoghurt and cucumber salad)",
    author: "DDlicious",
    license: "CC-BY-4.0",
    licenseUrl: CC_BY_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Mast_va_Khiar.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "salad_kale_mergh.webp",
    title: "Grilled chicken salad on romaine",
    author: "PattayaPatrol",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:DSC_7112_A_plate_of_grilled_chicken_Caesar_salad_on_a_table_set_for_dinner_with_glasses_of_red_wine_and_soft_candlelight_in_the_background.jpg",
    modifications: `${RESIZED} Brightness raised by 18% so the dish reads clearly on a card.`,
    projectGenerated: false,
  },
  {
    file: "salad_nakhod.webp",
    title: "Colorful healthy chickpea salad",
    author: "FitTasteTic / Jonas Zeschke",
    license: "CC-BY-SA-2.0",
    licenseUrl: CC_BY_SA_2_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Colorful_healthy_Chickpea_Salad_-_49859083608.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "tabbouleh.webp",
    title: "Tabouleh (parsley and bulgur salad)",
    author: "Miansari66",
    license: "CC0-1.0",
    licenseUrl: CC0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Tabouleh_1.JPG",
    modifications: RESIZED,
    projectGenerated: false,
  },

  // ------------------------------------------------------------------- Soups
  {
    file: "soup_adass.webp",
    title: "Bowl of lentil soup with green and red lentils",
    author: "Whoisjohngalt",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Bowl_of_lentil_soup_with_green_and_red_lentils.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "soup_sabzijat.webp",
    title: "Simple vegetable soup",
    author: "Scott Teresi",
    license: "CC-BY-SA-2.0",
    licenseUrl: CC_BY_SA_2_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Simple_vegetable_soup_2009.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },

  // -------------------------------------------------------- Main / protein
  {
    file: "mergh_porokoli.webp",
    title: "Roasted chicken dinner plate with broccoli and demi glace",
    author: "Michael J. Bennett",
    license: "CC-BY-SA-3.0",
    licenseUrl: CC_BY_SA_3_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Roasted_Chicken_Dinner_Plate,_Broccoli,_Demi_Glace.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "salmon_porokoli.webp",
    title: "Grilled plated salmon fillet",
    author: "DanaTentis",
    license: "CC0-1.0",
    licenseUrl: CC0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Grilled_plated_salmon_fillet.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "omelette_sabzijat.webp",
    title: "Omelette de verduras (vegetable omelette)",
    author: "Pequeño mar",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Omelette_de_verduras.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "hummus_sabzijat.webp",
    title: "Hummus dip",
    author: "Ella Olsson",
    license: "CC-BY-2.0",
    licenseUrl: CC_BY_2_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Hummus_Dip_(30863436677).jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "makaroni_lobia.webp",
    title: "Pasta e fagioli cannellini (pasta with white beans)",
    author: "Spinoziano",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Pasta_e_fagioli_cannellini.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },

  // ------------------------------------------------------- Breakfast / snack
  {
    file: "nan_test_avoocado.webp",
    title: "Sliced avocado toast",
    author: "Kjokkenutstyr",
    license: "CC-BY-SA-4.0",
    licenseUrl: CC_BY_SA_4_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Sliced_Avocado_Toast.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "mast_va_miveh.webp",
    title: "Yogurt, fruit and granola bowl",
    author: "T.Tseng",
    license: "CC-BY-2.0",
    licenseUrl: CC_BY_2_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Yogurt,_fruit,_granola_bowl_(34999358091).jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "pancake_moz.webp",
    title: "Pancakes with syrup",
    author: "Renee Comet / U.S. National Cancer Institute",
    license: "PublicDomain",
    licenseUrl: PUBLIC_DOMAIN_MARK,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:PancakesWithSyrup.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "kinva_nakhod.webp",
    title: "Quinoa, black bean and mango salad",
    author: "tomatoes and friends",
    license: "CC-BY-2.0",
    licenseUrl: CC_BY_2_0,
    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Quinoa,_Black_Bean,_and_Mango_Salad.png",
    modifications: RESIZED,
    projectGenerated: false,
  },
  {
    file: "fereni.webp",
    title: "Rice pudding with vanilla and cinnamon",
    author: "Rudi Riet",
    license: "CC-BY-SA-2.0",
    licenseUrl: CC_BY_SA_2_0,
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Rice_pudding_vanilla_cinnamon.jpg",
    modifications: RESIZED,
    projectGenerated: false,
  },

  // ------------------------------------------------- Project-generated art
  {
    file: "adasi.webp",
    title: "Adasi (lentil and rice pilaf) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "ash_jo.webp",
    title: "Ash jo (barley and bean soup) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "dolme_felfel.webp",
    title: "Dolme felfel (stuffed peppers) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "gheimeh_bademjan.webp",
    title: "Gheimeh bademjan (eggplant and meat stew) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "halim_gandom.webp",
    title: "Halim gandom (saffron rice pudding) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "kashk_bademjan.webp",
    title: "Kashk bademjan (fried eggplant with whey) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "khoresh_gheymeh.webp",
    title: "Khoresh gheymeh (meat and tomato stew) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "kofteh_tabrizi.webp",
    title: "Kofteh tabrizi (Persian meat balls) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "kookoo_sabzi.webp",
    title: "Kuku sabzi (herb frittata) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "mirza_ghasemi.webp",
    title: "Mirza ghasemi (roasted eggplant and egg) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "salad_shirazi.webp",
    title: "Salad shirazi (cucumber, tomato and onion salad) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
  {
    file: "soup_morgh_sabzijat.webp",
    title: "Soup morgh sabzijat (chicken vegetable soup) — project illustration",
    author: "",
    license: "PublicDomain",
    licenseUrl: "",
    sourceUrl: "",
    modifications: "Created for this project with a generative image model.",
    projectGenerated: true,
  },
];

const CREDIT_BY_FILE = new Map(RECIPE_IMAGE_CREDITS.map((c) => [c.file, c]));

/** Look up the credit entry for a file name inside `public/recipes/`. */
export function getRecipeImageCredit(file: string): RecipeImageCredit | undefined {
  return CREDIT_BY_FILE.get(file);
}

/** File name of a recipe image path such as `/recipes/adasi.jpg`. */
export function recipeImageFileName(imagePath: string): string {
  return imagePath.replace(/^\/recipes\//, "");
}
