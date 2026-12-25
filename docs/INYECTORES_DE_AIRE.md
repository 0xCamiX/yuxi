# Inyectores de aire en los muros

Requerimiento refinado (16 de diciembre de 2026). Documento de negocio; el código y la documentación técnica siguen en inglés.

## Problema

Las renovaciones por hora dependen de que el aire pueda entrar. Cuando las ventanas, puertas y rejillas suman pocos m² de área efectiva, o el recinto tiene muros medianeros, los extractores de cubierta quedan «ahogados»: por muchos que se agreguen, el objetivo no se alcanza. Hoy la única salida que ofrece Yuxi es agregar rejillas bajas, y no siempre hay muro libre para ellas.

## Historia de usuario

Como asesor, quiero agregar a la propuesta inyectores de aire en los muros (ventiladores industriales que empujan aire de afuera hacia adentro con un caudal conocido, en m³/h), y que Yuxi me diga cuántos hacen falta, para compensar la falta de área de entrada y llegar a las renovaciones objetivo del proyecto.

## Decisiones de alcance

| Tema | Decisión | Motivo |
| --- | --- | --- |
| Dónde viven | En la **propuesta**, junto a los extractores, las rejillas nuevas y la pintura térmica | Son una medida que se cotiza al cliente para llegar al objetivo; la situación actual no cambia. Un ventilador que ya existe se registra como hoy, en «Ventilación que ya existe». |
| Cómo se mide | Caudal por unidad en m³/h (o la unidad elegida en Preferencias) | Es el dato de placa de un ventilador industrial. |
| Física | Caudal impuesto que entra a la altura del inyector | Igual que el extractor mecánico existente, pero hacia adentro. El aire inyectado presuriza el recinto y sale por aberturas y extractores: el balance de masa lo resuelve solo. |
| Cuántos | Botón **Compensar al objetivo**: con el caudal y el tamaño elegidos, calcula la menor cantidad que cumple en el escenario de diseño, contando los extractores, las rejillas y la pintura de la propuesta, y los reparte en los muros libres | Es el objetivo del pedido. |
| Costo | Precio por unidad opcional, escrito por el asesor | El catálogo no tiene ventiladores; sin precio el costo queda «por definir». |

## Criterios de aceptación

1. En Propuesta aparece la sección **Inyectores de aire**. Cada inyector tiene muro, posición del centro a lo largo del muro, altura del centro, diámetro, caudal por unidad y precio opcional. Se pueden agregar, editar y quitar. No se ofrecen muros medianeros.
2. La simulación cuenta el caudal de cada inyector como aire fresco que entra al espacio ocupado. Las renovaciones por hora, la temperatura interior y los caminos del aire los incluyen; en la tabla de caminos el inyector aparece con su muro y su caudal.
3. Si el recinto no tiene por dónde dejar salir el aire (ninguna abertura abierta ni extractor), el inyector no mueve aire y la simulación lo avisa.
4. Si los inyectores presurizan el recinto más de 25 Pa, la simulación avisa que un ventilador axial entrega menos que su caudal de placa a esa presión y que conviene agregar salidas.
5. **Compensar al objetivo**: si la propuesta ya cumple, lo dice y no cambia nada. Si no, reemplaza los inyectores por la cantidad mínima que cumple y muestra las renovaciones antes y después. Si ni llenando los muros libres se cumple, ubica los que caben y lo dice.
6. La vista 3D dibuja los inyectores en su muro; el campo de aire los toma como entradas.
7. El reporte PDF lista los inyectores (muro, altura, diámetro, caudal) y su costo.
8. Cuando ninguna alternativa de la recomendación alcanza el objetivo, la recomendación sugiere compensar con inyectores.
9. Toda la interfaz está en inglés y en español. Los proyectos guardados antes abren igual (sin inyectores).

## Supuestos del cálculo

- El caudal es el del punto de trabajo: el ventilador entrega su caudal de placa contra la poca presión de un recinto ventilado. Por eso el aviso del criterio 4.
- El aire entra a la temperatura exterior; no se suma el calor del motor (una fracción pequeña frente al calor que arrastra el aire).
- La posición en el muro solo cambia el recorrido del aire en el campo 3D; en las cifras de una zona solo cuenta el caudal.

## Segunda entrega

Lo que la primera dejó fuera, ya construido:

| Tema | Lo construido |
| --- | --- |
| Página compartida | El resumen de la propuesta lista los inyectores con su caudal total y sus muros, y las opciones sin título los cuentan. Si el asesor comparte sin precios, el precio cotizado de cada inyector tampoco viaja. |
| Catálogo de ventiladores | Pestaña «Ventiladores de muro» en el Catálogo, con su curva caudal–presión (desde 0 Pa, el caudal nunca sube). Se siembran dos ventiladores axiales de 24" y 36" con curva provisional. Como con los extractores, el ingeniero mantiene la curva y el administrador el precio y las bajas. |
| Física con curva | Un inyector de catálogo entrega lo que su curva da contra la sobrepresión del recinto a su altura: el balance encuentra el punto de trabajo. Si queda por debajo del 80 % de su caudal de placa, la simulación lo dice. Su precio es el del catálogo. |
| Muro según el viento | En «Compensar al objetivo», «Primero el muro a barlovento» llena el muro que recibe el viento del escenario de diseño y sigue con el siguiente. Con curva, el viento a favor también le da más caudal. |
| Inyectores ya instalados | Nuevo tipo «Inyector de aire» en «Ventilación que ya existe», con caudal por unidad, cantidad y muro. Cuenta en la situación actual. Sin muro cuenta igual y el modelo pide el muro; en un muro medianero no cuenta y el modelo lo advierte. La IA puede proponerlo al analizar las fotos. |

## Tercera entrega: ubicación en cada fachada

Pedido (18 de diciembre de 2026): poder indicar dónde va cada inyector sobre cada fachada, tanto los que ya existen como los que se proponen.

| Tema | Lo construido |
| --- | --- |
| Vista «Fachadas» | En Propuesta, junto a 3D y Planta de cubierta. Muestra cada muro (A a D) visto desde afuera, con su frontón, ventanas, puertas y rejillas, los inyectores existentes (gris, punteados) y los propuestos (color). Los propuestos se arrastran o se mueven con las flechas. Cada botón de muro dice cuántos inyectores tiene. La tecla V recorre 3D → planta → fachadas. |
| Existentes por unidad | En «Ventilación que ya existe», un inyector guarda dónde está cada unidad (a lo largo del muro y altura) y su diámetro. Se arrastran en el alzado del muro o se escriben. Los modelos guardados antes, o leídos de las fotos, siguen funcionando: sus unidades se toman repartidas a lo largo del muro a la altura habitual hasta que se ubiquen. |
| Física | La altura de los existentes es la media de sus unidades; el campo de aire 3D hace entrar el aire por cada unidad donde está. |
| Vista 3D | Dibuja también los inyectores existentes (aro gris); un clic los selecciona en el modelo. |
| Compensar al objetivo | Los inyectores nuevos ya no quedan encima de los existentes: los esquiva como a las ventanas. |

## Cuarta entrega: extractores ya instalados, en fachada o sobre la cubierta

Pedido (22 y 23 de diciembre de 2026): poder ubicar un extractor existente en la fachada, o sobre la cubierta si va instalado allí.

| Tema | Lo construido |
| --- | --- |
| «Dónde está» | En «Ventilación que ya existe», un ventilador de extracción se pone en uno de los muros o «Sobre la cubierta». En el muro, cada unidad se arrastra en el alzado o se escribe su centro, como los inyectores. En la cubierta se arrastra sobre la planta; un recuadro toma varias y las mueve juntas. |
| Extractores eólicos existentes | También se ubican sobre la planta de la cubierta. Antes siempre se dibujaban repartidos por la cumbrera. |
| Física | El caudal de un ventilador de extracción no depende de dónde está. Sobre la cubierta y con cielo raso, toma el aire del entretecho, salvo que la conexión sea por ductos; si el entretecho está cerrado, la simulación avisa que no tiene por dónde tomar aire. En un muro medianero no cuenta y el modelo lo advierte. Un extractor eólico ubicado trabaja a la altura de la cubierta en su lugar: más abajo, menos tiro. |
| Reparto de los nuevos | Los extractores que se proponen ya no caen encima de los que tienen su puesto en la cubierta: los esquivan como a los de otra fase. |
| Sin ubicar | Los modelos guardados antes dan los mismos resultados: el ventilador cuenta igual y los eólicos se toman en lo más alto. |
| Vistas | El 3D los dibuja en su lugar (con ducto hacia afuera en el muro, con sombrero en la cubierta) y un clic los selecciona. La planta y las fachadas de Propuesta, el plano del informe y el de la página compartida muestran en gris los que ya existen. El aire animado sale por cada unidad. |

## Quinta entrega: aire a renovar, qué hacer primero y huella de carbono

Pedido (24 y 25 de diciembre de 2026): mostrar el volumen a renovar en las vistas 3D y en el informe, sugerir primero abrir y después inyectar, decir cuánto falta si la propuesta ya inyecta, no contar el aire que entra al revés por los extractores, y dar la huella de carbono.

| Tema | Lo construido |
| --- | --- |
| Volumen a renovar | Un recuadro en Modelo 3D y en el 3D de Propuesta con el volumen, el aire que debe entrar, el que entra, el que sale y el que falta, en el escenario de diseño. Se puede plegar. En la fase 2 cuenta las dos fases. |
| Extractores al revés | Si los ventiladores que sacan aire piden más del que dejan entrar las aberturas, el recinto queda en depresión y el aire entra por los extractores eólicos. Ese aire ya no cuenta como renovado, y se muestra aparte. En esos proyectos las renovaciones por hora bajan frente a versiones anteriores. |
| Qué hacer primero | La sección «Aire a renovar» de Propuesta prueba primero abrir todo y agregar rejillas en los muros libres. Si con eso alcanza, lo pone primero y la inyección queda como segunda opción. Si no alcanza, dice que el recinto es muy cerrado y que hacen falta inyectores. Los botones agregan rejillas o inyectores sin mover lo que ya está. |
| Ventiladores que ya están en el sitio | La propuesta puede dejarlos como están, invertir a inyectar los que sacan aire por un muro, o suspenderlos. Los de cubierta solo se suspenden: invertidos meterían el aire caliente que está sobre la teja. La app prueba las dos salidas y sugiere la mejor antes que comprar algo. Supone que el equipo invertido conserva su caudal, y lo advierte en la pantalla y en el informe. |
| Cuánto falta inyectar | Cuenta los inyectores que la propuesta ya tiene. Suele ser más que el aire que falta: al inyectar entra menos por las aberturas, y los extractores que trabajaban al revés vuelven a sacar. |
| Huella de carbono | En el informe: potencia, electricidad al año, kg de CO2e al año y huella evitada por el aire que se renueva sin electricidad; hoy, en la fase 1 y con la propuesta. Si los inyectores son indispensables, lo explica. Usa el factor de la red colombiana (Resolución UPME 085 de 2026) y las horas y días de uso de «Datos de la visita». |

## Fuera de alcance

- Las curvas sembradas son típicas, no de un fabricante: hay que reemplazarlas por las de la ficha del equipo que se instala.
- La potencia de los ventiladores ya instalados: no se pregunta, se estima por su caudal.
- El aire a renovar y la huella en la página compartida.
