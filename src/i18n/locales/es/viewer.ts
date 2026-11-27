import type en from '../en/viewer'

const viewer: typeof en = {
  ariaLabel: "Vista 3D del recinto",
  unavailable: "La vista 3D no está disponible: este equipo no pudo iniciar WebGL.",
  fit: "Centrar el recinto en la vista",
  roof: "Ver el techo (apagado: deja ver el interior)",
  dimensions: "Medidas: largo, ancho y alturas",
  person: "Persona de {height}, para leer la escala",
  personShortcut: "Figura humana para la escala",
  cut: "Cortar el modelo",
  cutValue: "{percent} % del ancho",
  cutHint: "Corta el modelo desde el muro A hacia adentro para ver el interior.",
  pause: "Pausar las partículas",
  resume: "Reanudar las partículas",
  pauseResume: "Pausar o reanudar las partículas",
  partyWallLabel: "{wall} · medianero",
  windLabel: "Viento {speed}",
  legendTemperature: "Temperatura del aire",
  legendSpeed: "Velocidad del aire",
  legendFresh: "{value} · fresco",
  legendOrMore: "{value} o más",
  illustrative: "Animación ilustrativa: el aire lento se muestra acelerado para que se vea su recorrido. Los caudales y la temperatura media salen del cálculo de red de flujo.",
  roofAbove: "Sobre el techo {temp}",
  roofBelow: "Bajo el techo {temp}",
  roofBelowFlux: "Bajo el techo {temp} · {flux} W/m²",
  roofAboveMeasured: "Medido arriba {temp}",
  roofBelowMeasured: "Medido abajo {temp}",
  heatPower: "{power} kW",
  legendRoof: "El techo toma su color de su temperatura; las flechas son el calor que emite hacia abajo.",
  dragHeatHint: "Arrastre un cubo rojo para mover esa fuente de calor.",
}

export default viewer
