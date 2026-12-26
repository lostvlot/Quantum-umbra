export type QualityPreset = "low" | "balanced" | "high";

export type WeaponId =
  | "kestrel"
  | "ironfang"
  | "viper45"
  | "spectre"
  | "ripper"
  | "obsidian"
  | "breachmaw"
  | "trench"
  | "longwake"
  | "eclipse"
  | "vanguard"
  | "colossus"
  | "vesper"
  | "helion"
  | "pulsar"
  | "resonator"
  | "bowie";

export type PerkId =
  | "iron"
  | "slipstream"
  | "rapid"
  | "overcharge"
  | "reserve"
  | "pulse";

export type EnemyClassId =
  | "drudge"
  | "walker"
  | "researcher"
  | "guard"
  | "hazmat"
  | "runner"
  | "crawler"
  | "skitter"
  | "bulwark"
  | "bloom"
  | "latch"
  | "spitter"
  | "berserker"
  | "stalker"
  | "sovereign";

export type AiState =
  | "approach"
  | "breach"
  | "chase"
  | "flank"
  | "investigate"
  | "search"
  | "attack"
  | "spit"
  | "stagger"
  | "dead";

export type RoundPhase = "menu" | "intermission" | "combat" | "gameover";

export type EventKind = "none" | "powerdip" | "breach" | "toxic";

export type StationKind =
  | "wallbuy"
  | "perk"
  | "reliquary"
  | "forge"
  | "armor"
  | "exo"
  | "power"
  | "glyph"
  | "terminal"
  | "log"
  | "door"
  | "barricade"
  | "chamber";

export interface Vec2 {
  x: number;
  z: number;
}

export interface Aabb {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface PlayerCommand {
  moveX: number;
  moveZ: number;
  yaw: number;
  pitch: number;
  fire: boolean;
  ads: boolean;
  reload: boolean;
  jump: boolean;
  interact: boolean;
  sprint: boolean;
  switchSlot: 0 | 1 | 2;
  melee: boolean;
  crouch: boolean;
  slide: boolean;
  grenade: boolean;
  holdUse: boolean;
}

export interface WeaponDef {
  id: WeaponId;
  name: string;
  damage: number;
  headMul: number;
  rpm: number;
  mag: number;
  reserve: number;
  reload: number;
  spreadHip: number;
  spreadAds: number;
  recoil: number;
  range: number;
  pellets: number;
  automatic: boolean;
  pierce: number;
  chain: number;
  loudness: number;
  price: number;
  rarity: "common" | "rare" | "legendary";
}

export interface WeaponInstance {
  id: WeaponId;
  mag: number;
  reserve: number;
  upgraded: boolean;
  forgeTier?: number;
}

export interface PerkDef {
  id: PerkId;
  name: string;
  blurb: string;
  price: number;
}

export interface EnemyDef {
  id: EnemyClassId;
  name: string;
  hp: number;
  speed: number;
  damage: number;
  radius: number;
  height: number;
  attackRange: number;
  attackCd: number;
  sight: number;
  hear: number;
  score: number;
  color: number;
}

export interface Enemy {
  id: number;
  classId: EnemyClassId;
  x: number;
  y: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  state: AiState;
  lastKnownX: number;
  lastKnownZ: number;
  searchT: number;
  attackT: number;
  staggerT: number;
  barricadeId: string | null;
  inside: boolean;
  flankSign: number;
  path: Vec2[];
  pathI: number;
  alive: boolean;
  spitCd: number;
  stuckT: number;
  lastX: number;
  lastZ: number;
  attackAnim: number;
  hitRegion: "head" | "body" | "limb";
}

export interface DoorState {
  id: string;
  open: boolean;
  cost: number;
  locked: boolean;
}

export interface BarricadeState {
  id: string;
  boards: number;
  maxBoards: number;
}

export interface SoundEvent {
  x: number;
  z: number;
  radius: number;
  ttl: number;
}

export interface FxEvent {
  kind:
    | "shot"
    | "hit"
    | "headshot"
    | "kill"
    | "reload"
    | "hurt"
    | "door"
    | "buy"
    | "power"
    | "round"
    | "mystery"
    | "explode"
    | "spit"
    | "repair"
    | "deny"
    | "discover"
    | "melee";
  x?: number;
  z?: number;
  text?: string;
  weapon?: WeaponId;
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  ttl: number;
  damage: number;
}

export interface InteractHint {
  kind: StationKind;
  label: string;
  id: string;
}

export interface PlayerState {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  yaw: number;
  pitch: number;
  health: number;
  maxHealth: number;
  armor: number;
  armorMax: number;
  armorTier: number;
  armorBrokenT: number;
  points: number;
  stamina: number;
  grounded: boolean;
  sliding: boolean;
  slideT: number;
  wallRunT: number;
  vaultT: number;
  landT: number;
  sprintBlend: number;
  moveState: "idle" | "walk" | "sprint" | "slide" | "jump" | "vault" | "wallrun" | "land";
  ads: boolean;
  slot: 0 | 1;
  weapons: [WeaponInstance | null, WeaponInstance | null];
  perks: PerkId[];
  reloadT: number;
  fireT: number;
  hurtT: number;
  kills: number;
  headshots: number;
  repairs: number;
  hasExo?: boolean;
  doubleJumpUsed?: boolean;
  grenades?: number;
}

export interface GameSnapshot {
  tick: number;
  time: number;
  phase: RoundPhase;
  round: number;
  intermissionT: number;
  remaining: number;
  alive: number;
  player: PlayerState;
  enemies: Enemy[];
  doors: DoorState[];
  barricades: BarricadeState[];
  power: boolean;
  event: EventKind;
  eventT: number;
  toxic: Aabb | null;
  hint: InteractHint | null;
  fx: FxEvent[];
  projectiles: Projectile[];
  mysteryOpen: boolean;
  chamberOpen: boolean;
  glyphProgress: number;
  score: number;
  message: string;
  messageT: number;
  reliquaryRoom: string;
  drops?: import('./powerups').PowerUpDrop[];
  activePowerUps?: import('./powerups').ActivePowerUps;
}

export const EMPTY_COMMAND: PlayerCommand = {
  moveX: 0,
  moveZ: 0,
  yaw: 0,
  pitch: 0,
  fire: false,
  ads: false,
  reload: false,
  jump: false,
  interact: false,
  sprint: false,
  switchSlot: 0,
  melee: false,
  crouch: false,
  slide: false,
  grenade: false,
  holdUse: false,
};
