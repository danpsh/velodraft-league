// What each Grand Tour card shows: a map of the host country with the start
// and finish, the leader's jersey, and a few facts about the 2027 route.
// Each Grand Tour league's pages can use the same map and jersey.
// Facts as announced by the organisers (Giro Nov 3 2026, Tour Oct 22 2026);
// the Vuelta route is presented in early 2027.
export const GT_IMAGERY = {
  'giro-d-italia': {
    map: 'assets/art/map-giro.svg',
    mapAlt: 'Map of Italy: start in Trieste, finish in Rome',
    jersey: 'assets/art/jersey-giro.svg',
    jerseyName: 'Maglia rosa',
    facts: ['3,419 km in 21 stages', 'Mortirolo twice, Gavia, and the Zoncolan on stage 20', 'Two time trials'],
  },
  'tour-de-france': {
    map: 'assets/art/map-tour.svg',
    mapAlt: 'Map of Britain and France: start in Edinburgh, finish in Paris',
    jersey: 'assets/art/jersey-tour.svg',
    jerseyName: 'Maillot jaune',
    facts: ['Scotland, England and Wales in the first three days', '71 km of time trials', 'Queen stage to the Col du Portet on stage 18'],
  },
  'vuelta-a-espana': {
    map: 'assets/art/map-vuelta.svg',
    mapAlt: 'Map of Spain: start in Santiago de Compostela, finish in Madrid',
    jersey: 'assets/art/jersey-vuelta.svg',
    jerseyName: 'Maillot rojo',
    facts: ['Opens with a road stage in Santiago', 'At least four stages in Galicia', 'Full route presented in early 2027'],
  },
};

// The photos on the homepage, for the credits line.
export const HOME_PHOTO_CREDITS = [
  { what: 'Gardena Pass', by: 'Intricate Explorer', url: 'https://unsplash.com/photos/L6-l45Y_om0' },
  { what: 'forest road', by: 'Rob Wingate', url: 'https://unsplash.com/photos/MXl86dgC_js' },
  { what: 'road', by: 'Sergeon', url: 'https://unsplash.com/photos/19RpB355O8g' },
];
