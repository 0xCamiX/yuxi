// Words of the guide for clients: how Yuxi works and how to read a study, in
// plain language. The example is the sample project of the core with the first
// alternative it recommends; `e2e/share-link.mjs` fails when the engine gives
// other figures, so change both together.

import type { Locale } from '@yuxi/ui/lib/types'

/** A name in bold and what it says. */
type Point = [name: string, text: string]

export interface GuideTexts {
  title: string
  description: string
  kicker: string
  lead: string
  otherLanguage: string
  contents: string
  path: { id: string; title: string; lead: string; steps: Point[]; again: string; photos: string }
  air: { id: string; title: string; lead: string; drawing: string; parts: Point[]; roof: string }
  engine: { id: string; title: string; lead: string; steps: Point[]; method: string }
  power: { id: string; title: string; lead: string; points: Point[] }
  example: { id: string; title: string; lead: string; headers: [string, string, string]; rows: [string, string, string][]; calm: string; today: Point; proposal: Point; scale: string }
  report: { id: string; title: string; lead: string; headers: [string, string]; rows: [name: string, meaning: string, example: string][] }
  view: { id: string; title: string; lead: string; steps: Point[]; privacy: string }
  trust: { id: string; title: string; lead: string; behind: string; behindPoints: string[]; limits: string; limitPoints: string[] }
  glossary: { id: string; title: string; words: Point[] }
}

export const guide: Record<Locale, GuideTexts> = {
  es: {
    title: 'Cómo entender su proyecto de ventilación',
    description: 'Cómo calcula Yuxi, qué significa cada cifra del estudio y qué tan confiable es.',
    kicker: 'Guía de Yuxi',
    lead: 'Yuxi construye un modelo de su recinto, calcula cuánto aire entra y sale con el clima de su sitio, y muestra qué cambia con cada propuesta antes de instalar un solo equipo.',
    otherLanguage: 'English',
    contents: 'En esta guía',
    path: {
      id: 'recorrido',
      title: 'De la visita a la propuesta',
      lead: 'Las cifras de su estudio salen de su recinto y de su clima, no de un promedio general.',
      steps: [
        ['Visita al sitio', 'Medidas, fotos, aberturas y fuentes de calor.'],
        ['Modelo en 3D', 'Su recinto a escala, revisado por el asesor.'],
        ['Clima del sitio', 'Viento, temperatura y sol de su ubicación.'],
        ['Simulación', 'Aire y calor, hoy y con cada propuesta.'],
        ['Lo que usted recibe', 'El estudio con las cifras y la vista en 3D.'],
      ],
      again: 'Si una propuesta no cumple el objetivo, el asesor puede ajustarla y simularla otra vez: más extractores, rejillas, inyectores o pintura térmica.',
      photos: 'Las fotos de la visita pueden leerse con inteligencia artificial, que sugiere dónde hay puertas y ventanas. El asesor revisa esas sugerencias.',
    },
    air: {
      id: 'aire',
      title: 'Qué mueve el aire en su recinto',
      lead: 'El viento y el aire caliente que sube pueden ventilar un recinto sin motores, si el aire tiene por dónde entrar y por dónde salir.',
      drawing: 'Corte de una bodega: el aire fresco entra por abajo y el caliente sale por el extractor del techo.',
      parts: [
        ['El sol', 'Calienta la teja, y ese calor baja al interior.'],
        ['El viento', 'Empuja aire por un lado y lo succiona por el otro.'],
        ['Las entradas bajas', 'Dejan pasar el aire fresco de afuera.'],
        ['Las máquinas y las personas', 'Suman calor adentro.'],
        ['El aire caliente', 'Pesa menos: sube y se acumula bajo el techo.'],
        ['El extractor eólico', 'Saca el aire caliente sin gastar electricidad.'],
      ],
      roof: 'La cubierta suele ser la mayor fuente de calor. En la bodega de ejemplo de esta guía entrega hoy unos 53 kW hacia adentro, más de cuatro veces lo que entrega su horno de 12 kW.',
    },
    engine: {
      id: 'calculo',
      title: 'Cómo calcula Yuxi',
      lead: 'Yuxi busca el punto de equilibrio de su recinto: la presión en la que entra tanto aire como sale, y la temperatura en la que entra tanto calor como se va.',
      steps: [
        ['Lleva el viento hasta su techo.', 'Parte del clima del sitio y lo ajusta a la altura de la cubierta y al terreno que la rodea.'],
        ['Revisa cada paso de aire.', 'Cada puerta, ventana, rejilla, extractor y ventilador tiene su tamaño, su altura y su lugar.'],
        ['Suma el calor.', 'Cuenta el sol sobre la cubierta, las personas, la iluminación y las máquinas.'],
        ['Busca el equilibrio.', 'Ajusta la presión y la temperatura de adentro hasta que todo cuadra.'],
        ['Repite para cada clima.', 'Hace la misma cuenta sin viento, con el viento habitual y con viento alto, hoy y con cada propuesta.'],
      ],
      method: 'Es un modelo de red de flujo, un método conocido de la ingeniería de ventilación. Los coeficientes de presión del viento vienen de la guía de la AIVC para edificios bajos, y el perfil del viento, de ASHRAE.',
    },
    power: {
      id: 'alcance',
      title: 'Qué puede hacer Yuxi con su proyecto',
      lead: 'Prueba en el computador lo que en la obra saldría caro corregir.',
      points: [
        ['Dimensiona simulando.', 'No usa una regla de extractores por metro cuadrado: prueba cantidades hasta cumplir el objetivo con el clima de su sitio.'],
        ['Revisa por dónde entra el aire.', 'Un extractor rinde poco si el aire no tiene por dónde entrar. Yuxi avisa cuánto falta y propone primero abrir lo que ya existe, luego rejillas y, solo si no alcanza, inyectores.'],
        ['Trata la cubierta como fuente de calor.', 'Calcula la temperatura de la teja por encima y por debajo, y cuánto baja con pintura térmica.'],
        ['Aprovecha lo que ya está instalado.', 'Prueba si conviene suspender los ventiladores del sitio o invertirlos para que inyecten aire fresco.'],
        ['Divide la obra en dos fases.', 'Muestra cómo queda el recinto después de cada una.'],
        ['Compara varias propuestas.', 'Las simula todas en las mismas condiciones, para elegir con cifras.'],
        ['Calcula la huella de carbono.', 'Estima la electricidad de los ventiladores al año y lo que evita el aire que se mueve sin motores.'],
      ],
    },
    example: {
      id: 'ejemplo',
      title: 'Un ejemplo con cifras',
      lead: 'Una bodega de 30 × 20 m en Bogotá, con un horno, pasa de 1,5 a 6,0 renovaciones de aire por hora y baja de 31,5 a 27,0 °C adentro, con 19,5 °C afuera. La propuesta son 38 extractores eólicos de 31 pulgadas y 13,7 m² de rejillas bajas, sin motores.',
      headers: ['Clima', 'Renovaciones por hora', 'Temperatura adentro'],
      rows: [
        ['Sin viento', '1,6 → 6,7', '34,7 → 28,5 °C'],
        ['Viento medio, 6,1 km/h', '1,5 → 6,0', '31,5 → 27,0 °C'],
        ['Viento alto, 11,7 km/h', '1,5 → 13,8', '29,4 → 23,4 °C'],
      ],
      calm: 'La propuesta cumple incluso sin viento, porque el aire caliente sube y sale solo por los extractores. Es una bodega de demostración, no la de un cliente.',
      today: ['Hoy', 'El aire caliente, en naranja, se queda bajo el techo y alrededor del horno.'],
      proposal: ['Con la propuesta', 'El aire fresco, en azul, entra por las rejillas verdes y el caliente sale por los extractores.'],
      scale: 'La escala de colores de cada imagen es distinta: el naranja más fuerte es 37,4 °C o más en la primera y 30,8 °C o más en la segunda.',
    },
    report: {
      id: 'cifras',
      title: 'Qué significa cada cifra',
      lead: 'Empiece por dos: las renovaciones por hora y la temperatura adentro, hoy y con la propuesta. Las demás explican de dónde salen.',
      headers: ['Cifra', 'En la bodega de ejemplo'],
      rows: [
        ['Renovaciones por hora', 'Cuántas veces se cambia todo el aire del recinto en una hora.', '1,5 hoy; 6,0 con la propuesta'],
        ['Objetivo', 'Las renovaciones que se buscan según el uso. Para bodegas se recomiendan de 5 a 10 (DIN 1946).', '6 por hora'],
        ['Temperatura adentro', 'El promedio de todo el recinto, no la de un punto.', '31,5 °C hoy; 27,0 °C con la propuesta'],
        ['Temperatura de la cubierta', 'La de la teja bajo el sol, por encima y por debajo.', '43 °C y 42 °C hoy'],
        ['Volumen a renovar', 'El aire que cabe en el recinto.', '4.200 m³'],
        ['Aire que debe entrar', 'El volumen multiplicado por el objetivo.', '25.200 m³/h'],
        ['Aire que aún falta', 'Lo que debe entrar menos lo que entra.', '18.800 m³/h hoy; nada con la propuesta'],
        ['Escenario de diseño', 'El clima con el que se dimensiona: un día caluroso con el viento medio del sitio.', '19,5 °C afuera y viento de 6,1 km/h'],
        ['Huella de carbono', 'Lo que emite en un año la electricidad de los ventiladores.', '0 kg: la propuesta no usa motores'],
      ],
    },
    view: {
      id: 'vista-3d',
      title: 'Cómo explorar su recinto en 3D',
      lead: 'La página de su proyecto abre en el celular o en el computador, sin instalar nada.',
      steps: [
        ['Compare.', 'Toque «Hoy» y luego «Con la propuesta» para ver el recinto como está y como quedaría.'],
        ['Quite el techo.', 'El botón de la casa lo oculta y deja ver el aire por dentro.'],
        ['Siga los puntos.', 'Los azules son aire fresco y los rojos, aire caliente.'],
        ['Gire y acerque.', 'En el celular, deslice un dedo para girar y separe dos dedos para acercar. Con el mouse, arrastre con el botón izquierdo y use las lupas + y −.'],
        ['Mire de cerca.', 'El botón de corte rebana el recinto para ver adentro, y el de pantalla completa agranda la vista.'],
      ],
      privacy: 'La página de su proyecto es de solo lectura y no muestra sus datos de contacto ni las fotos de la visita.',
    },
    trust: {
      id: 'confianza',
      title: 'Qué tan confiables son las cifras',
      lead: 'Son estimaciones de ingeniería para decidir y comparar propuestas, no una garantía de desempeño.',
      behind: 'Lo que las respalda',
      behindPoints: [
        'El cálculo exige que entre tanto aire como sale y que el calor también cuadre.',
        'Más de 200 pruebas automáticas revisan el programa, incluido ese balance.',
        'El estudio dice sus advertencias, y el informe en PDF incluye las bases de cálculo y el origen de los datos.',
        'Si se mide la temperatura de la cubierta en el sitio, Yuxi ajusta el cálculo a esa medida.',
      ],
      limits: 'Lo que conviene saber',
      limitPoints: [
        'La temperatura es un promedio del recinto. Junto a una máquina caliente hará más calor.',
        'La animación en 3D es ilustrativa. Usa los caudales calculados, pero no reemplaza un estudio CFD, que simula el aire punto por punto.',
        'Mientras un extractor no tenga mediciones propias, su rendimiento viene de fichas de fabricantes. El estudio lo advierte.',
        'El viento real cambia de un día a otro. Por eso se muestran varios climas y no uno solo.',
        'La posición final de los equipos se ajusta en la instalación, según la estructura.',
      ],
    },
    glossary: {
      id: 'glosario',
      title: 'Glosario',
      words: [
        ['Extractor eólico', 'Equipo de cubierta que saca el aire caliente sin electricidad.'],
        ['Inyector', 'Ventilador con motor que empuja aire de afuera hacia adentro.'],
        ['Rejilla', 'Abertura fija para que entre aire, casi siempre a baja altura.'],
        ['Efecto chimenea', 'El aire caliente pesa menos, sube y sale por lo alto, aun sin viento.'],
        ['Caudal', 'La cantidad de aire que se mueve, en metros cúbicos por hora (m³/h).'],
        ['Muro medianero', 'Muro compartido con el vecino, por el que no puede entrar aire.'],
        ['Pintura térmica', 'Refleja el sol para que la cubierta se caliente menos.'],
        ['CO2e', 'Gases de efecto invernadero, medidos como dióxido de carbono.'],
      ],
    },
  },
  en: {
    title: 'How to read your ventilation study',
    description: 'How Yuxi calculates, what each figure of the study means and how far to trust it.',
    kicker: 'Yuxi guide',
    lead: 'Yuxi builds a model of your building, works out how much air comes in and goes out with the climate of your site, and shows what each proposal changes before a single unit is installed.',
    otherLanguage: 'Español',
    contents: 'In this guide',
    path: {
      id: 'steps',
      title: 'From the visit to the proposal',
      lead: 'The figures of your study come from your building and your climate, not from a general average.',
      steps: [
        ['Site visit', 'Measurements, photos, openings and heat sources.'],
        ['3D model', 'Your building to scale, reviewed by the advisor.'],
        ['Site climate', 'Wind, temperature and sun at your location.'],
        ['Simulation', 'Air and heat, today and with each proposal.'],
        ['What you receive', 'The study, with its figures and the 3D view.'],
      ],
      again: 'When a proposal misses the target, the advisor can adjust it and simulate it again: more turbines, louvers, supply fans or thermal paint.',
      photos: 'The photos of the visit can be read with artificial intelligence, which suggests where the doors and windows are. The advisor reviews those suggestions.',
    },
    air: {
      id: 'air',
      title: 'What moves the air in your building',
      lead: 'Wind and rising hot air can ventilate a building without motors, as long as the air has a way in and a way out.',
      drawing: 'Section of a warehouse: fresh air comes in low and hot air leaves through the turbine on the roof.',
      parts: [
        ['The sun', 'Heats the roofing, and that heat comes down indoors.'],
        ['The wind', 'Pushes air in on one side and draws it out on the other.'],
        ['The low inlets', 'Let the fresh air from outside in.'],
        ['Machines and people', 'Add heat indoors.'],
        ['The hot air', 'Weighs less: it rises and gathers under the roof.'],
        ['The wind turbine', 'Takes the hot air out without using electricity.'],
      ],
      roof: 'The roof is usually the largest heat source. In the sample warehouse of this guide it sends some 53 kW indoors today, more than four times what its 12 kW oven does.',
    },
    engine: {
      id: 'calculation',
      title: 'How Yuxi calculates',
      lead: 'Yuxi looks for the balance point of your building: the pressure at which as much air comes in as goes out, and the temperature at which as much heat comes in as leaves.',
      steps: [
        ['It takes the wind to your roof.', 'It starts from the climate of the site and adjusts it to the height of the roof and the terrain around it.'],
        ['It goes through every path of air.', 'Each door, window, louver, turbine and fan has its size, its height and its place.'],
        ['It adds up the heat.', 'It counts the sun on the roof, the people, the lighting and the machines.'],
        ['It finds the balance.', 'It adjusts the indoor pressure and temperature until everything adds up.'],
        ['It repeats for each climate.', 'It does the same sum with no wind, with the usual wind and with high wind, today and with each proposal.'],
      ],
      method: 'It is a flow-network model, a well-known method in ventilation engineering. The wind pressure coefficients come from the AIVC guide for low-rise buildings, and the wind profile from ASHRAE.',
    },
    power: {
      id: 'scope',
      title: 'What Yuxi can do with your project',
      lead: 'It tries on the computer what would be expensive to correct on site.',
      points: [
        ['It sizes by simulating.', 'It uses no rule of turbines per square metre: it tries quantities until the target is met with the climate of your site.'],
        ['It checks where the air comes in.', 'A turbine does little when the air has no way in. Yuxi says how much is missing and suggests first opening what is there, then louvers and, only when that is not enough, supply fans.'],
        ['It treats the roof as a heat source.', 'It works out the temperature of the roofing above and below, and how far thermal paint brings it down.'],
        ['It uses what is already installed.', 'It tries whether the fans on site are better stopped or turned around to bring fresh air in.'],
        ['It splits the work into two phases.', 'It shows how the building is left after each one.'],
        ['It compares several proposals.', 'It simulates them all under the same conditions, so you can choose with figures.'],
        ['It works out the carbon footprint.', 'It estimates the electricity of the fans over a year and what the air moved without motors avoids.'],
      ],
    },
    example: {
      id: 'example',
      title: 'An example with figures',
      lead: 'A 30 × 20 m warehouse in Bogotá, with an oven, goes from 1.5 to 6.0 air changes per hour and from 31.5 to 27.0 °C indoors, with 19.5 °C outside. The proposal is 38 wind turbines of 31 inches and 13.7 m² of low louvers, with no motors.',
      headers: ['Climate', 'Air changes per hour', 'Temperature indoors'],
      rows: [
        ['No wind', '1.6 → 6.7', '34.7 → 28.5 °C'],
        ['Mean wind, 6.1 km/h', '1.5 → 6.0', '31.5 → 27.0 °C'],
        ['High wind, 11.7 km/h', '1.5 → 13.8', '29.4 → 23.4 °C'],
      ],
      calm: 'The proposal meets the target even without wind, because the hot air rises and leaves through the turbines by itself. It is a demonstration warehouse, not that of a client.',
      today: ['Today', 'The hot air, in orange, stays under the roof and around the oven.'],
      proposal: ['With the proposal', 'The fresh air, in blue, comes in through the green louvers and the hot air leaves through the turbines.'],
      scale: 'Each picture has its own colour scale: the strongest orange is 37.4 °C or more in the first and 30.8 °C or more in the second.',
    },
    report: {
      id: 'figures',
      title: 'What each figure means',
      lead: 'Start with two: the air changes per hour and the temperature indoors, today and with the proposal. The others explain where they come from.',
      headers: ['Figure', 'In the sample warehouse'],
      rows: [
        ['Air changes per hour', 'How many times all the air of the building is replaced in an hour.', '1.5 today; 6.0 with the proposal'],
        ['Target', 'The air changes sought for the use of the building. For warehouses, 5 to 10 are recommended (DIN 1946).', '6 per hour'],
        ['Temperature indoors', 'The average of the whole building, not that of one spot.', '31.5 °C today; 27.0 °C with the proposal'],
        ['Roof temperature', 'That of the roofing under the sun, above and below.', '43 °C and 42 °C today'],
        ['Volume to renew', 'The air that fits in the building.', '4,200 m³'],
        ['Air that must come in', 'The volume multiplied by the target.', '25,200 m³/h'],
        ['Air still missing', 'What must come in minus what comes in.', '18,800 m³/h today; none with the proposal'],
        ['Design scenario', 'The climate used for sizing: a hot day with the mean wind of the site.', '19.5 °C outside and wind of 6.1 km/h'],
        ['Carbon footprint', 'What the electricity of the fans emits in a year.', '0 kg: the proposal uses no motors'],
      ],
    },
    view: {
      id: '3d-view',
      title: 'How to explore your building in 3D',
      lead: 'The page of your project opens on a phone or a computer, with nothing to install.',
      steps: [
        ['Compare.', 'Press “Today” and then “With the proposal” to see the building as it is and as it would be.'],
        ['Take the roof off.', 'The house button hides it and lets you see the air inside.'],
        ['Follow the dots.', 'The blue ones are fresh air and the red ones, hot air.'],
        ['Turn it and come closer.', 'On a phone, slide one finger to turn it and spread two fingers to come closer. With the mouse, drag with the left button and use the + and − magnifiers.'],
        ['Look inside.', 'The cut button slices the building to see within, and the full screen button makes the view larger.'],
      ],
      privacy: 'The page of your project is read-only and shows neither your contact details nor the photos of the visit.',
    },
    trust: {
      id: 'trust',
      title: 'How far to trust the figures',
      lead: 'They are engineering estimates to decide and to compare proposals, not a guarantee of performance.',
      behind: 'What backs them',
      behindPoints: [
        'The calculation requires as much air to come in as goes out, and the heat to add up too.',
        'More than 200 automated tests check the program, that balance included.',
        'The study states its warnings, and the PDF report includes the basis of calculation and where the data comes from.',
        'When the temperature of the roof is measured on site, Yuxi adjusts the calculation to it.',
      ],
      limits: 'What is good to know',
      limitPoints: [
        'The temperature is an average of the building. Next to a hot machine it will be hotter.',
        'The 3D animation is illustrative. It uses the computed flows, but it does not replace a CFD study, which simulates the air point by point.',
        'Until a turbine has measurements of its own, its performance comes from manufacturers’ data sheets. The study says so.',
        'Real wind changes from one day to the next. That is why several climates are shown and not just one.',
        'The final position of the equipment is adjusted during installation, according to the structure.',
      ],
    },
    glossary: {
      id: 'glossary',
      title: 'Glossary',
      words: [
        ['Wind turbine', 'Unit on the roof that takes the hot air out without electricity.'],
        ['Supply fan', 'Fan with a motor that pushes air from outside in.'],
        ['Louver', 'Fixed opening that lets air in, almost always placed low.'],
        ['Stack effect', 'Hot air weighs less, rises and leaves at the top, even without wind.'],
        ['Flow', 'The amount of air that moves, in cubic metres per hour (m³/h).'],
        ['Party wall', 'Wall shared with the neighbour, through which no air can come in.'],
        ['Thermal paint', 'Reflects the sun so that the roof heats up less.'],
        ['CO2e', 'Greenhouse gases, measured as carbon dioxide.'],
      ],
    },
  },
}
