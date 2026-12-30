// 36 套统一空镜目录图（v1.7.1 主人授权导入原图；v1.7.2 压成
// 长边 480px/q60 WebP 缩略图，4.41MiB→0.49MiB，高清原图仍在
// 仓库 scenes/<sceneId>/scene.webp，未随前端包内联）。
// 目录卡与已收进场景在无用户上传/生成图时回落到这里的目录图；
// 用户上传或重新生成的 blob 图优先。
import s0 from "./assets/scenes/scene_001_boutique_fitting_room.webp";
import s1 from "./assets/scenes/scene_002_walk_in_closet.webp";
import s2 from "./assets/scenes/scene_003_select_shop_display.webp";
import s3 from "./assets/scenes/scene_004_entryway_full_mirror.webp";
import s4 from "./assets/scenes/scene_005_sunny_living_room.webp";
import s5 from "./assets/scenes/scene_006_cozy_night_bedroom.webp";
import s6 from "./assets/scenes/scene_007_sunset_plant_balcony.webp";
import s7 from "./assets/scenes/scene_008_quiet_wood_study.webp";
import s8 from "./assets/scenes/scene_009_homely_kitchen_dining.webp";
import s9 from "./assets/scenes/scene_010_sunny_rooftop_garden.webp";
import s10 from "./assets/scenes/scene_011_modern_office_window_desk.webp";
import s11 from "./assets/scenes/scene_012_creative_studio_table.webp";
import s12 from "./assets/scenes/scene_013_calm_consultation_window.webp";
import s13 from "./assets/scenes/scene_014_university_library_seat.webp";
import s14 from "./assets/scenes/scene_015_indie_cafe_window.webp";
import s15 from "./assets/scenes/scene_016_rainy_night_bookstore.webp";
import s16 from "./assets/scenes/scene_017_chinese_tea_courtyard.webp";
import s17 from "./assets/scenes/scene_018_evening_riverfront_walk.webp";
import s18 from "./assets/scenes/scene_019_cozy_bistro_dessert.webp";
import s19 from "./assets/scenes/scene_020_sycamore_street_corner.webp";
import s20 from "./assets/scenes/scene_021_morning_park_track.webp";
import s21 from "./assets/scenes/scene_022_indoor_sports_lounge.webp";
import s22 from "./assets/scenes/scene_023_sunset_seaside_boardwalk.webp";
import s23 from "./assets/scenes/scene_024_mountain_inn_tea_deck.webp";
import s24 from "./assets/scenes/scene_025_moody_velvet_mirror_room.webp";
import s25 from "./assets/scenes/scene_026_hotel_suite_full_mirror.webp";
import s26 from "./assets/scenes/scene_027_candlelit_bedroom_mirror.webp";
import s27 from "./assets/scenes/scene_028_private_bath_vanity_mirror.webp";
import s28 from "./assets/scenes/scene_029_silk_canopy_night_bedroom.webp";
import s29 from "./assets/scenes/scene_030_skyline_hotel_glass_suite.webp";
import s30 from "./assets/scenes/scene_031_candlelit_soaking_tub.webp";
import s31 from "./assets/scenes/scene_032_rainy_night_window_lounge.webp";
import s32 from "./assets/scenes/scene_033_private_onsen_courtyard_night.webp";
import s33 from "./assets/scenes/scene_034_vintage_red_velvet_lounge.webp";
import s34 from "./assets/scenes/scene_035_fireplace_cabin_night_suite.webp";
import s35 from "./assets/scenes/scene_036_french_boudoir_lace_window.webp";
export const BUILTIN_SCENE_COVERS: Record<string, string> = {
  "scene_001_boutique_fitting_room": s0,
  "scene_002_walk_in_closet": s1,
  "scene_003_select_shop_display": s2,
  "scene_004_entryway_full_mirror": s3,
  "scene_005_sunny_living_room": s4,
  "scene_006_cozy_night_bedroom": s5,
  "scene_007_sunset_plant_balcony": s6,
  "scene_008_quiet_wood_study": s7,
  "scene_009_homely_kitchen_dining": s8,
  "scene_010_sunny_rooftop_garden": s9,
  "scene_011_modern_office_window_desk": s10,
  "scene_012_creative_studio_table": s11,
  "scene_013_calm_consultation_window": s12,
  "scene_014_university_library_seat": s13,
  "scene_015_indie_cafe_window": s14,
  "scene_016_rainy_night_bookstore": s15,
  "scene_017_chinese_tea_courtyard": s16,
  "scene_018_evening_riverfront_walk": s17,
  "scene_019_cozy_bistro_dessert": s18,
  "scene_020_sycamore_street_corner": s19,
  "scene_021_morning_park_track": s20,
  "scene_022_indoor_sports_lounge": s21,
  "scene_023_sunset_seaside_boardwalk": s22,
  "scene_024_mountain_inn_tea_deck": s23,
  "scene_025_moody_velvet_mirror_room": s24,
  "scene_026_hotel_suite_full_mirror": s25,
  "scene_027_candlelit_bedroom_mirror": s26,
  "scene_028_private_bath_vanity_mirror": s27,
  "scene_029_silk_canopy_night_bedroom": s28,
  "scene_030_skyline_hotel_glass_suite": s29,
  "scene_031_candlelit_soaking_tub": s30,
  "scene_032_rainy_night_window_lounge": s31,
  "scene_033_private_onsen_courtyard_night": s32,
  "scene_034_vintage_red_velvet_lounge": s33,
  "scene_035_fireplace_cabin_night_suite": s34,
  "scene_036_french_boudoir_lace_window": s35,
};
export const builtinSceneCover = (sceneId: string | null | undefined) =>
  sceneId ? BUILTIN_SCENE_COVERS[sceneId] : undefined;
