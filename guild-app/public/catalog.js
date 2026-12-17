// Reference list of what the game offers, copied from Fred's screenshots of 17/12/2026 (French game client).
// Names stay as the game shows them, so members can match them to their screen.
// Rarity follows the colour of the card frame in the game, best first.
export const RARITIES = ['red', 'orange', 'purple', 'blue', 'green'];

const list = (rarity, names) => names.map((name) => ({ name, rarity }));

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
];

// Drones: the "Illustré" screen (27/27).
export const DRONES = [
  ...list('orange', ['Dragon', 'Orion', 'Aigle', 'Paon', 'Oiseau de Paradis', 'Grue', 'Sagittaire', 'Lyre', 'Fourneau']),
  ...list('purple', ['Cyclope', 'Hydra', 'Harpies', 'Nāga', 'Licorne', 'Méduse', 'Liche', 'Cerbère', 'Manticore']),
  ...list('blue', ['Chasseur', 'Messager', 'Éclaireur', 'Sentinelle', 'Garde', 'Chevalier', 'Gladiateur', 'Rôdeur', 'Ninja']),
];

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

// Sentinels: every one that appears in a combination.
export const SENTINELS = [
  ...list('red', ['Bombardier', 'Griffes Fendes', 'Raid', 'Armure Lourde', 'Plume Rapide']),
  ...list('orange', ['Dôme Céleste', 'Roc', 'Tourbillon', 'Ombre Fuyante', 'Arc Voltaïque', 'Fureur Brûlante']),
  ...list('purple', ['Astre Illusoire', 'Shadeguard', 'Bouclier Sacré', 'Aile Cendrée', 'Dragontooth']),
  ...list('blue', ['Armure Barbare', 'Coup Fulgurant', 'Pointe Épineuse']),
  ...list('green', ['Stormquill', 'Étoile Guidante']),
].map((s) => ({ ...s, combo: COMBOS.find((c) => c.sentinels.includes(s.name))?.name }));

export const rarityOf = (kind, name) =>
  ({ pilot: PILOTS, drone: DRONES, sentinel: SENTINELS })[kind]?.find((x) => x.name === name)?.rarity;
