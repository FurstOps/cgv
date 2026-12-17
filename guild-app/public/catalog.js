// Reference list of what the game offers, copied from Fred's screenshots of 17/12/2026 (French game client).
// Names stay as the game shows them, so members can match them to their screen.
// Rarity follows the colour of the card frame in the game, best first.
export const RARITIES = ['red', 'orange', 'purple', 'blue', 'green'];
// Grades by frame colour (Fred, 17/12/2026): the same for sentinels and everything else in the game.
export const GRADES = { red: 'SSR', orange: 'SR', purple: 'R', blue: 'N', green: 'G' };

const list = (rarity, names) => names.map((name) => ({ name, rarity }));

// Fighters: only the 3 SSR fighters most players use (screenshots of 17/12/2026). SSR shows in red in the game.
// damage is the fighter's damage type: physical or energy.
export const FIGHTERS = [
  { name: 'Conquérant', rarity: 'red', grade: 'SSR', damage: 'physical' },
  { name: 'Destructeur', rarity: 'red', grade: 'SSR', damage: 'energy' },
  { name: 'Thor', rarity: 'red', grade: 'SSR', damage: 'energy' },
];

// Fighter skins (Mimétisme), all from limited events. kind: standard | holo (holographic).
// bonus is what the screenshots of 17/12/2026 show; Everblaze's was not visible.
export const SKINS = [
  { name: 'Corgi', rarity: 'purple', grade: 'R', kind: 'standard', bonus: { en: 'Combat resistance boost +5% at Lv 5, +1% per level', fr: 'Boost des Résistances au Combat +5 % au niv. 5, +1 % par niveau' } },
  { name: 'Everblaze', rarity: 'purple', grade: 'R', kind: 'standard', bonus: null },
  { name: 'Leviathan', rarity: 'orange', grade: 'SR', kind: 'holo', bonus: { en: 'Combat attribute boost +10% at max level', fr: 'Boost des Attributs de Combat +10 % au niveau max' } },
];

// Pilots: the Recruit screen sorted by quality. Leonalra and Fina Star were not recruited yet on the screenshots.
export const PILOTS = [
  ...list('red', ['Léna', 'Rosalinde', 'Seraphina', 'Elandir', 'Auraeon', 'Leonalra']),
  ...list('orange', [
    'Héphaïstos', 'Skuld', 'Viko Dream', 'Lillian Ray', 'Iris Meow', 'Dean Laser', 'Kerron Joy', 'Chloé', 'Cassius', 'Béryl',
    'Iris', 'Damera', 'Aiden', 'Nymphe', 'Thétis', 'Shangô', 'Viviane', 'Morrigan', 'Eiréné', 'Spes', 'Sif', 'Oyá', 'Bellone',
    'Vesna', 'Héraclès', 'Susanoo', 'Clotho', 'Siegfried', 'Brunehilde', 'Mwindo', 'Hela', 'Lancelot', 'Hestia', 'Athéna',
    'Hanzō', 'Artémis', 'Freyja', 'Fina Star',
  ]),
  ...list('purple', [
    'Épona', 'Jason', 'Grâce', 'Gabriel', 'Fiona', 'Evelyne', 'Darren', 'Lora', 'Hébé', 'Kali', 'Aphrodite', 'Janus', 'Uzume',
    'Tyché', 'Belphégor', 'Daedalus', 'Pâris', 'Minerve', 'Vulcain', 'Hécate', "Jeanne d'Arc", 'Gullveig', 'Amon', 'Morgane',
    'Nuada', 'Vestale', 'Valkyrie', 'Lucifer', 'Gunnlod', 'Guenièvre',
  ]),
  ...list('blue', [
    'Axel', 'Hades', 'Hayley', 'Flore', "Diarmaid O'Duibhne", 'Indra', 'Pudge', 'Eir', 'Ariane', 'Pandore', 'Hélène', 'Baldr',
    'Kaguya-Hime', 'Achille', 'Juliette', 'Cuchulain',
  ]),
].map((x) => ({ ...x, grade: GRADES[x.rarity] }));

// Drones: the "Illustré" screen (27/27).
export const DRONES = [
  ...list('orange', ['Dragon', 'Orion', 'Aigle', 'Paon', 'Oiseau de Paradis', 'Grue', 'Sagittaire', 'Lyre', 'Fourneau']),
  ...list('purple', ['Cyclope', 'Hydra', 'Harpies', 'Nāga', 'Licorne', 'Méduse', 'Liche', 'Cerbère', 'Manticore']),
  ...list('blue', ['Chasseur', 'Messager', 'Éclaireur', 'Sentinelle', 'Garde', 'Chevalier', 'Gladiateur', 'Rôdeur', 'Ninja']),
].map((x) => ({ ...x, grade: GRADES[x.rarity] }));

// Sentinel combinations: owning every sentinel of a combination turns its bonus on.
// stat is a key of the i18n "stat_*" labels; value is what the game adds.
export const COMBOS = [
  { name: "Dôme d'Acier", stat: 'boss_dmg', value: '+2%', sentinels: ['Stormquill', 'Armure Barbare'] },
  { name: 'Patrouille des Cieux Étoilés', stat: 'counter', value: '+2%', sentinels: ['Étoile Guidante', 'Astre Illusoire'] },
  { name: 'Souffle du Dragon des Abysses', stat: 'electric', value: '+2%', sentinels: ['Coup Fulgurant', 'Shadeguard'] },
  { name: 'Double Pulsar', stat: 'burn', value: '+2%', sentinels: ['Pointe Épineuse', 'Bouclier Sacré'] },
  { name: 'Rempart Lumineux', stat: 'crit', value: '+2%', sentinels: ['Aile Cendrée', 'Dôme Céleste'] },
  { name: 'Souffle Fendant le Ciel', stat: 'dodge', value: '+2%', sentinels: ['Dragontooth', 'Roc'] },
  { name: "Concert de l'Ombre Furtive", stat: 'phys_def', value: '+20', sentinels: ['Tourbillon', 'Ombre Fuyante', 'Arc Voltaïque'] },
  { name: 'Fureur Quantique', stat: 'energy_def', value: '+20', sentinels: ['Fureur Brûlante', 'Bombardier'] },
  { name: "Ouverture d'Oméga", stat: 'pvp_dmg', value: '+3%', sentinels: ['Griffes Fendes', 'Raid', 'Armure Lourde', 'Plume Rapide'] },
];

const SENTINEL_GRADES = GRADES;

// Sentinels: every one that appears in a combination.
export const SENTINELS = [
  ...list('red', ['Bombardier', 'Griffes Fendes', 'Raid', 'Armure Lourde', 'Plume Rapide']),
  ...list('orange', ['Dôme Céleste', 'Roc', 'Tourbillon', 'Ombre Fuyante', 'Arc Voltaïque', 'Fureur Brûlante']),
  ...list('purple', ['Astre Illusoire', 'Shadeguard', 'Bouclier Sacré', 'Aile Cendrée', 'Dragontooth']),
  ...list('blue', ['Armure Barbare', 'Coup Fulgurant', 'Pointe Épineuse']),
  ...list('green', ['Stormquill', 'Étoile Guidante']),
].map((s) => ({ ...s, grade: SENTINEL_GRADES[s.rarity], combo: COMBOS.find((c) => c.sentinels.includes(s.name))?.name }));


// Mecha souls: the hexagon slot under Base in Formation. Skill numbers are those shown at the skill level
// on the screenshots of 17/12/2026; they grow with the soul's level. stats are keys of the i18n "stat_*" labels.
const soul = (name, rarity, skill, stats, en, fr) => ({ name, rarity, skill, stats, desc: { en, fr } });
export const MECHA_SOULS = [
  soul('Empereur Dragon', 'red', 'Tir de Saturation', ['sentinel_weaken', 'crit', 'counter_weaken', 'crit_dmg_red'],
    '+22% damage bonus against all enemies while their HP is above 60%.',
    'Augmente le bonus aux dégâts de 22 % contre tous les ennemis lorsque leurs PV sont supérieurs à 60 %.'),
  soul('Coccinelle', 'blue', "Réparation d'Urgence", ['energy_def', 'boss_dmg', 'heal_weaken', 'hit'],
    'The first time HP drops below 30%: restores 15% of max HP (PvP fights only).',
    'Quand les PV tombent pour la première fois sous 30 % : restaure 15 % des PV max (uniquement en combat JcJ).'),
  soul('Esprit Corgi', 'red', 'Calcul Balistique', ['boss_dmg_taken', 'final_dmg', 'dodge', 'crit_dmg'],
    'Every 2 s, if the first hit taken is dodged: +3.6% damage against all enemies and +3.6% healing boost, stacks 3 times, until the end of the fight.',
    'Toutes les 2 s, si la première attaque reçue est esquivée : +3,6 % de dégâts contre tous les ennemis et +3,6 % de Renforcement de Soin, cumulable 3 fois, jusqu’à la fin du combat.'),
  soul('Guerrière', 'red', 'Renforcement de la Défense', ['phys_pen', 'sentinel_boost', 'electric', 'burn_weaken'],
    'At the start of the fight: +24% critical resistance, electric weakening and burn weakening, until the end of the fight.',
    'Au début du combat : +24 % de résistance aux coups critiques, d’affaiblissement électrique et d’affaiblissement de brûlure, jusqu’à la fin du combat.'),
  soul('Esprit Aqueux', 'red', "Bouclier d'Urgence", ['energy_pen', 'final_dmg_red', 'burn', 'electric_weaken'],
    'The first time HP drops below 41%: +35% damage reduction. Permanent.',
    'Quand les PV tombent pour la première fois sous 41 % : +35 % de réduction des dégâts. Effet permanent.'),
  soul('Pic Brûlant', 'red', 'Analyse des Points Faibles', ['phys_def', 'heal_boost', 'counter', 'crit_res'],
    '+35% damage against enemies below 35% HP.',
    '+35 % de dégâts contre les ennemis sous 35 % de PV.'),
  soul('Fée', 'red', 'Tir Multiple', ['energy_def', 'heal_weaken', 'boss_dmg', 'hit'],
    'Every 2 s: deals 405% of attack to enemies.',
    'Toutes les 2 s : inflige 405 % de l’attaque aux ennemis.'),
  soul('Messager Stellaire', 'red', 'Turbulence Thermique', ['boss_dmg_taken', 'final_dmg', 'dodge', 'crit_dmg'],
    'With 3 burn drones deployed, every 3 drone skills: chance of +35% burn damage, up to 5 stacks. +10% chance per 10% of burn boost above the target’s burn weakening (max 100%).',
    'Avec 3 drones de combustion déployés, toutes les 3 compétences de drone : chance de +35 % de dégâts de brûlure, jusqu’à 5 cumuls. +10 % de chance par tranche de 10 % de renforcement de brûlure au-dessus de l’affaiblissement de la cible (max 100 %).'),
  soul('Lune Obscure', 'red', 'Polyvalent', ['final_dmg_red', 'crit', 'counter_weaken', 'crit_dmg_red'],
    'At the start of the fight: +28% hit chance and counterattack weakening.',
    'Au début du combat : +28 % de chance de toucher et d’affaiblissement de contre-attaque.'),
  soul('Armure Maudite', 'red', 'Renforcement Thermique Avancé', ['phys_pen', 'sentinel_boost', 'electric', 'burn_weaken'],
    'Every 2 s: +7.8% burn boost, stacks 3 times. Permanent.',
    'Toutes les 2 s : +7,8 % de renforcement de brûlure, cumulable 3 fois. Effet permanent.'),
  soul('Aile Dorée', 'red', 'Champ Réfléchissant Avancé', ['energy_pen', 'sentinel_weaken', 'burn', 'electric_weaken'],
    'Every 2 s: +7.8% counterattack boost, stacks 3 times. Permanent.',
    'Toutes les 2 s : +7,8 % de renforcement de contre-attaque, cumulable 3 fois. Effet permanent.'),
  soul('Yuki-onna', 'red', 'Perce-Armure', ['phys_def', 'heal_boost', 'counter', 'crit_res'],
    'After 10 s of fight: +150 physical and energy penetration until the end of the fight.',
    'Après 10 s de combat : +150 de perforation physique et énergétique, jusqu’à la fin du combat.'),
  soul('Tyrant', 'red', 'Renforcement Électromagnétique Avancé', ['energy_def', 'boss_dmg', 'heal_weaken', 'hit'],
    'At the start of the fight: +28% electric boost for 15 s.',
    'Au début du combat : +28 % de renforcement électrique pendant 15 s.'),
  soul('Roi Grenouille', 'orange', 'Surchauffe', ['boss_dmg_taken', 'final_dmg', 'dodge', 'crit_dmg'],
    'Every 2 s, if the first fighter, cannon or missile attack crits: removes 3 Burn stacks from yourself and +12% critical damage, up to 8 stacks, until the end of the fight.',
    'Toutes les 2 s, si la première attaque du chasseur, des canons ou du missile est critique : dissipe 3 cumuls de Brûlure sur soi et +12 % de dégâts critiques, jusqu’à 8 cumuls, jusqu’à la fin du combat.'),
  soul('Œil Maléfique', 'orange', 'Conversion Thermique', ['phys_pen', 'sentinel_boost', 'electric', 'burn_weaken'],
    'At the start of the fight: +10.5% burn damage, and critical rate above the enemy’s critical resistance turns into burn critical rate (2.6% per 10%).',
    'Au début du combat : +10,5 % de dégâts de brûlure, et le taux de critique au-delà de la résistance de l’ennemi devient du taux de critique de brûlure (2,6 % par tranche de 10 %).'),
  soul('Pieuvre', 'orange', 'Overclocking de Drone', ['energy_pen', 'sentinel_weaken', 'burn', 'electric_weaken'],
    'With 3 electric drones deployed, every 3 drone skills: chance to cut their cooldown by 17.5%, up to 3 stacks. +1% chance per 1% of electric boost above the target’s electric weakening (max 100%).',
    'Avec 3 drones électriques déployés, toutes les 3 compétences de drone : chance de réduire leur recharge de 17,5 %, jusqu’à 3 cumuls. +1 % de chance par 1 % de renforcement électrique au-dessus de l’affaiblissement de la cible (max 100 %).'),
  soul('Chauve-souris Sanguine', 'orange', 'Réorganisation Structurelle', ['phys_def', 'heal_boost', 'counter', 'crit_res'],
    'Every 2 s, if the first hit taken is dodged: restores 2.7% of lost HP. PvP only.',
    'Toutes les 2 s, si la première attaque reçue est esquivée : restaure 2,7 % des PV perdus. JcJ uniquement.'),
  soul("Griffe d'Acier", 'orange', 'Renforcement de Sentinelle Avancé', ['energy_def', 'boss_dmg', 'heal_weaken', 'hit'],
    'Every 2 s: +7% sentinel boost, stacks 5 times. Permanent.',
    'Toutes les 2 s : +7 % de renforcement de sentinelle, cumulable 5 fois. Effet permanent.'),
  soul('Dragon Frénétique', 'orange', 'Champ Défensif', ['sentinel_boost', 'dodge', 'counter', 'burn_weaken'],
    'Once the fight starts: +16% damage reduction. Permanent.',
    'Après le début du combat : +16 % de réduction des dégâts. Effet permanent.'),
  soul('Rugissement', 'orange', 'Contre-attaque Intelligente', ['sentinel_weaken', 'boss_dmg', 'crit', 'electric_weaken'],
    'Every 2 s, if the first hit taken is dodged: deals 405% of attack to enemies.',
    'Toutes les 2 s, si la première attaque reçue est esquivée : inflige 405 % de l’attaque aux ennemis.'),
  soul('Corbeau Sombre', 'orange', 'Maintenance Nanométrique', ['boss_dmg_taken', 'heal_boost', 'electric', 'crit_res'],
    'Every 2 s: 30% chance to restore 345% extra HP. PvP only.',
    'Toutes les 2 s : 30 % de chances de restaurer 345 % de PV supplémentaires. JcJ uniquement.'),
  soul('Libellule', 'purple', 'Détonation', ['phys_pen', 'sentinel_boost', 'electric', 'burn_weaken'],
    'Every 2 s: chance to deal 520% damage to the enemy. +8% chance per 10% of burn boost above the target’s burn weakening (max 80%).',
    'Toutes les 2 s : chance d’infliger 520 % de dégâts à l’ennemi. +8 % de chance par tranche de 10 % de renforcement de brûlure au-dessus de l’affaiblissement de la cible (max 80 %).'),
  soul('Boule de Feu', 'green', 'Analyse Tactique', ['phys_def', 'heal_boost', 'counter', 'crit_res'],
    'At the start of the fight: +20.1% damage against bosses until the end of the fight.',
    'Au début du combat : +20,1 % de bonus aux dégâts contre les boss, jusqu’à la fin du combat.'),
].map((x) => ({ ...x, grade: GRADES[x.rarity] }));

export const rarityOf = (kind, name) =>
  ({ fighter: FIGHTERS, skin: SKINS, pilot: PILOTS, drone: DRONES, sentinel: SENTINELS, mecha: MECHA_SOULS })[kind]?.find((x) => x.name === name)?.rarity;

// Gems: 6 cabins of 2 gems (2 attack, 2 defense, 2 support, 12 gems in all). One gem per effect below.
// name is the game's name where the screenshots show it (null otherwise). seen is the value at the gem level on
// the screenshots of 17/12/2026: attack bonuses go +330 (Lv 5), +480 (Lv 6), +690 (Lv 7); percentages equal the level.
const gem = (cabin, name, en, fr, seen) => ({ cabin, name, effect: { en, fr }, seen });
export const GEM_CABINS = { attack: 'red', defense: 'blue', support: 'green' };
export const GEMS = [
  gem('attack', 'Gemme de Canon principal', 'Main cannon attack', 'Attaque de Canon principal', 'Lv 5: +330'),
  gem('attack', null, 'Auxiliary cannon attack', 'Attaque de Canon auxiliaire', 'Lv 7: +690'),
  gem('attack', null, 'Missile attack', 'Attaque de Missile', 'Lv 7: +690'),
  gem('defense', null, 'HP', 'PV', 'Lv 7: +2760'),
  gem('defense', null, 'Damage taken from all enemies reduced', 'Dégâts infligés par tous les ennemis réduits', 'Lv 7: +7%'),
  gem('defense', null, 'Dodge chance', "Chance d'esquiver", 'Lv 7: +7%'),
  gem('support', 'Gemme de renforcement', 'Attack against bosses, and less damage taken from bosses',
    "Attaque contre les Boss, et moins de dégâts subis des Boss", 'Lv 6: +480 / 6%'),
  gem('support', 'Gemme terrestre', 'Attack against ground and water enemies, and less damage taken from them',
    "Attaque contre les ennemis du sol et de l'eau, et moins de dégâts subis de leur part", 'Lv 7: +690 / 7%'),
  gem('support', null, 'Attack against air enemies (players included), and less damage taken from flying units (players included)',
    'Attaque contre les ennemis aériens (joueurs compris), et moins de dégâts subis des unités de vol (joueurs comprises)', 'Lv 6: +480 / 6%'),
];

// Engines seen in the game (Formation > Engine). All engines share the same rank and level; only the equipped one
// counts. Only the names on Fred's screenshots of 17/12/2026 so far.
export const ENGINES = [{ name: 'Moteur de réfraction prismatique', rarity: 'orange' }];
