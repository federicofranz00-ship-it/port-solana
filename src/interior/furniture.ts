/**
 * Interior item catalogue. Sizes in meters: `w` across the item's front, `d` front-to-back.
 * Sprites (`int_<type>`, 64 px/m) are drawn with the item's back at the top of the image and its
 * front facing down, i.e. rot 0 = front toward local +v. `floor` items are drawn under everything
 * and never collide.
 */
export interface ItemSpec {
  w: number;
  d: number;
  collide: boolean;
  color: number;
  floor?: boolean;
  /** Drawn by something else (roof units are part of the building's roof view). */
  hidden?: boolean;
  /** Draw order inside the room (higher on top). */
  z?: number;
  /** Taller than a gun held at chest height: stops bullets. Everything else (desks, tables, counters, beds) is shot over. */
  tall?: boolean;
  /** Hangs from the ceiling (fans): drawn over everything, never collides. */
  overhead?: boolean;
  /** Upholstered: tinted with the building's fabric colour. */
  fabric?: boolean;
}

export const ITEMS = {
  // living
  sofa: { w: 2.1, d: 0.9, collide: true, color: 0x5b6b8a, fabric: true },
  armchair: { w: 0.9, d: 0.9, collide: true, color: 0x6b5b8a, fabric: true },
  coffee_table: { w: 1.1, d: 0.6, collide: true, color: 0x7a5a3a },
  tv_stand: { w: 1.6, d: 0.45, collide: true, color: 0x2a2a2e },
  rug: { w: 2.2, d: 1.5, collide: false, color: 0x9a5a4a, floor: true, fabric: true },
  plant: { w: 0.55, d: 0.55, collide: true, color: 0x3f7a3a, z: 2 },
  bookshelf: { w: 1.2, d: 0.4, collide: true, color: 0x6a4a2a, tall: true },
  // bedroom
  bed_double: { w: 1.6, d: 2.1, collide: true, color: 0xd8d2c4, fabric: true },
  bed_single: { w: 1.0, d: 2.0, collide: true, color: 0xc8d2d8, fabric: true },
  nightstand: { w: 0.5, d: 0.45, collide: true, color: 0x7a5a3a },
  wardrobe: { w: 1.2, d: 0.6, collide: true, color: 0x6a4a2a, tall: true },
  dresser: { w: 1.2, d: 0.5, collide: true, color: 0x7a5a3a },
  // kitchen / dining
  kitchen_counter: { w: 1.8, d: 0.62, collide: true, color: 0xb8b2a6 },
  stove: { w: 0.75, d: 0.65, collide: true, color: 0x3a3a3e },
  fridge: { w: 0.8, d: 0.75, collide: true, color: 0xe6e6e6, tall: true },
  dining_set: { w: 1.8, d: 1.6, collide: true, color: 0x8a6a4a },
  // bathroom
  toilet: { w: 0.45, d: 0.7, collide: true, color: 0xf2f2f2 },
  bath_sink: { w: 0.6, d: 0.45, collide: true, color: 0xf2f2f2 },
  bathtub: { w: 1.7, d: 0.8, collide: true, color: 0xf0f4f6 },
  shower: { w: 0.9, d: 0.9, collide: true, color: 0xcfe0ea, tall: true },
  washer: { w: 0.65, d: 0.65, collide: true, color: 0xe8e8e8 },
  // office
  desk_set: { w: 1.4, d: 1.25, collide: true, color: 0x8a7a64 },
  filing_cabinet: { w: 0.5, d: 0.6, collide: true, color: 0x8a8f96 },
  water_cooler: { w: 0.4, d: 0.4, collide: true, color: 0x9fc8e6 },
  meeting_table: { w: 2.4, d: 1.8, collide: true, color: 0x6a5a4a },
  reception_desk: { w: 2.4, d: 0.9, collide: true, color: 0x9a8a74 },
  waiting_chairs: { w: 2.0, d: 0.6, collide: true, color: 0x4a6a8a, fabric: true },
  safe: { w: 0.8, d: 0.7, collide: true, color: 0x55595f },
  // retail
  store_counter: { w: 2.4, d: 0.8, collide: true, color: 0xb88a5a },
  // roof
  ac_unit: { w: 1.6, d: 1.6, collide: true, color: 0xc9ced4, hidden: true, tall: true },
  shelf_gondola: { w: 2.6, d: 0.9, collide: true, color: 0xd0c8b8, tall: true },
  wall_shelf: { w: 2.0, d: 0.5, collide: true, color: 0xc8b89a, tall: true },
  drinks_cooler: { w: 2.0, d: 0.8, collide: true, color: 0xb8d8e8, tall: true },
  gun_case: { w: 2.0, d: 0.7, collide: true, color: 0x6a7a84 },
  gun_rack: { w: 2.4, d: 0.4, collide: true, color: 0x4a3a2a, tall: true },
  // food & drink
  table_4: { w: 1.5, d: 1.5, collide: true, color: 0x8a6a4a },
  bar_counter: { w: 3.0, d: 0.8, collide: true, color: 0x6a3a2a },
  bar_stool: { w: 0.45, d: 0.45, collide: true, color: 0x2a2a2a, z: 1 },
  pool_table: { w: 1.4, d: 2.5, collide: true, color: 0x2f6a3a },
  pro_stove: { w: 1.4, d: 0.9, collide: true, color: 0x8a9096 },
  prep_table: { w: 1.6, d: 0.7, collide: true, color: 0xc0c6cc },
  // industrial
  pallet_rack: { w: 3.6, d: 1.1, collide: true, color: 0x3a5a8a, tall: true },
  pallets: { w: 1.2, d: 1.2, collide: true, color: 0x9a7a4a },
  boxes: { w: 1.0, d: 0.8, collide: true, color: 0xa88a5a },
  workbench: { w: 2.0, d: 0.8, collide: true, color: 0x7a6a54 },
  tool_cabinet: { w: 1.2, d: 0.5, collide: true, color: 0xb83a2a },
  car_lift: { w: 3.0, d: 5.0, collide: false, color: 0x5a5f66, floor: true },
  // home extras
  floor_lamp: { w: 0.45, d: 0.45, collide: true, color: 0xe8dcc0, z: 2 },
  side_table: { w: 0.5, d: 0.5, collide: true, color: 0x8a6a4a },
  ottoman: { w: 0.7, d: 0.7, collide: true, color: 0x8a5a4a, fabric: true },
  kitchen_island: { w: 1.9, d: 0.95, collide: true, color: 0xd8d2c8 },
  piano: { w: 1.5, d: 0.65, collide: true, color: 0x1a1a1e },
  aquarium: { w: 1.2, d: 0.45, collide: true, color: 0x2a3a4a, tall: true },
  bar_cart: { w: 0.8, d: 0.45, collide: true, color: 0xc8a050 },
  home_desk: { w: 1.3, d: 1.15, collide: true, color: 0xe0d6c4 },
  treadmill: { w: 0.85, d: 1.9, collide: true, color: 0x2a2a2e },
  weight_bench: { w: 1.6, d: 1.1, collide: true, color: 0x3a3a40 },
  toy_box: { w: 0.8, d: 0.5, collide: true, color: 0xe85a4a },
  play_mat: { w: 1.6, d: 1.2, collide: false, color: 0x6ab8e8, floor: true },
  crib: { w: 0.75, d: 1.3, collide: true, color: 0xf0e8dc },
  console_table: { w: 1.2, d: 0.35, collide: true, color: 0x6a4a2a },
  shoe_rack: { w: 0.9, d: 0.35, collide: true, color: 0x8a7a64 },
  laundry_basket: { w: 0.5, d: 0.5, collide: true, color: 0xd8c8a0 },
  ironing_board: { w: 1.4, d: 0.4, collide: true, color: 0x9ab8d8 },
  // medical
  exam_bed: { w: 0.8, d: 1.9, collide: true, color: 0xdde8ee },
  // jewellery, electronics, clothing
  jewel_case: { w: 1.6, d: 0.7, collide: true, color: 0x9fc4d8 },
  tv_wall: { w: 2.4, d: 0.45, collide: true, color: 0x1e2228, tall: true },
  display_table: { w: 1.6, d: 0.9, collide: true, color: 0xe8e4dc },
  clothes_rack: { w: 1.6, d: 0.6, collide: true, color: 0x8a6a9a, tall: true },
  // fast food
  ff_booth: { w: 1.8, d: 1.5, collide: true, color: 0xc8402e, fabric: true },
  fryer: { w: 1.2, d: 0.8, collide: true, color: 0x9aa0a6 },
  soda_fountain: { w: 1.0, d: 0.6, collide: true, color: 0x3a3a40 },
  // bank
  teller_counter: { w: 4.0, d: 0.9, collide: true, color: 0x8a6a48 },
  atm: { w: 0.8, d: 0.6, collide: true, color: 0x4a5a6a, tall: true },
  vault_door: { w: 1.8, d: 0.9, collide: true, color: 0x7a8088, tall: true },
  // nightclub
  dance_floor: { w: 4.5, d: 4.5, collide: false, color: 0x6a3aa8, floor: true },
  dj_booth: { w: 2.2, d: 1.0, collide: true, color: 0x22222a },
  // gym
  dumbbell_rack: { w: 1.8, d: 0.6, collide: true, color: 0x3a3a40 },
  lockers: { w: 1.8, d: 0.6, collide: true, color: 0x5a7a9a, tall: true },
  // laundromat, barber
  dryer: { w: 0.75, d: 0.75, collide: true, color: 0xdadcde, tall: true },
  barber_chair: { w: 0.75, d: 0.8, collide: true, color: 0xa83a32 },
  barber_station: { w: 1.1, d: 0.45, collide: true, color: 0xd8d0c4 },
  // mall
  kiosk: { w: 2.2, d: 1.4, collide: true, color: 0xd8b86a },
  mall_bench: { w: 1.8, d: 0.55, collide: true, color: 0x8a6a4a, fabric: true },
  // signs of life
  dog_bed: { w: 1.0, d: 0.8, collide: true, color: 0x8a6a4a },
  cat_bed: { w: 0.65, d: 0.65, collide: false, color: 0x9a8a7a, floor: true, z: 1 },
  clothes_pile: { w: 0.8, d: 0.6, collide: false, color: 0x6a7a9a, floor: true, z: 1 },
  shoes: { w: 0.5, d: 0.35, collide: false, color: 0x3a3a3a, floor: true, z: 1 },
  plant_palm: { w: 0.9, d: 0.9, collide: true, color: 0x3f7a3a, z: 2 },
  plant_monstera: { w: 0.8, d: 0.8, collide: true, color: 0x3f7a3a, z: 2 },
  rug_round: { w: 1.9, d: 1.9, collide: false, color: 0x8a7a6a, floor: true, fabric: true },
  rug_runner: { w: 2.6, d: 0.85, collide: false, color: 0x8a4a3a, floor: true, fabric: true },
  ceiling_fan: { w: 1.3, d: 1.3, collide: false, color: 0xd8d2c4, overhead: true },
  stock_boxes: { w: 1.0, d: 0.8, collide: true, color: 0xa88a5a },
  mop_bucket: { w: 0.7, d: 0.6, collide: true, color: 0xe8c43a },
  basket_stack: { w: 0.5, d: 0.5, collide: true, color: 0xc8402e },
  magazine_rack: { w: 1.2, d: 0.4, collide: true, color: 0x8a8f96, tall: true },
  vending_machine: { w: 1.0, d: 0.8, collide: true, color: 0xc8402e, tall: true },
  copier: { w: 1.0, d: 0.7, collide: true, color: 0xd8d8d4 },
  server_rack: { w: 0.7, d: 1.0, collide: true, color: 0x22252a, tall: true },
  arcade_machine: { w: 0.7, d: 0.8, collide: true, color: 0x3a2a6a, tall: true },
  jukebox: { w: 0.9, d: 0.6, collide: true, color: 0x9a4a2a, tall: true },
  office_bin: { w: 0.4, d: 0.4, collide: true, color: 0x5a5f66 },
} satisfies Record<string, ItemSpec>;

export type ItemType = keyof typeof ITEMS;

export function spec(t: ItemType): ItemSpec {
  return ITEMS[t];
}
