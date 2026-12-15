// Yas Marina grandstands. `at` = metres after the start/finish line (centre of the stand);
// `side` = +1 left / -1 right of the direction of travel. Positions were read off the data track map.
export const STANDS = [
  { id: 'main', name: 'Main Grandstand', view: 'Start/finish straight', at: -90, side: 1, length: 220, rows: 24, color: 0xd9d9d9,
    blurb: 'Opposite the pit garages. Lights out, pit stops, and the chequered flag right in front of you.' },
  { id: 'north', name: 'North Grandstand', view: 'Turn 5 hairpin', at: 1290, lookAt: 1390, side: -1, length: 150, rows: 20, color: 0x2f6fde,
    blurb: 'Watch the cars brake from 330 km/h into the Turn 5 hairpin, a favourite place to dive down the inside.' },
  { id: 'west', name: 'West Grandstand', view: 'Back straight', at: 2330, side: -1, length: 170, rows: 18, color: 0xe2a400,
    blurb: 'The cars at full speed on the long back straight, with the slipstream battles building toward Turn 6.' },
  { id: 'south', name: 'South Grandstand', view: 'Turn 9 · where Max passed Oscar', at: 3555, lookAt: 3572, side: -1, length: 180, rows: 22, color: 0xd6262c,
    blurb: 'Facing the braking zone for Turn 9. On lap 57 Verstappen dived down the inside of Piastri right here to take the lead.' },
  { id: 'marina', name: 'Marina Grandstand', view: 'Turns 12–14 · the marina', at: 4300, side: -1, length: 130, rows: 16, color: 0x13a8a8,
    blurb: 'Tight, twisty marina section near the hotel, with yachts behind you and the cars close up.' },
];
