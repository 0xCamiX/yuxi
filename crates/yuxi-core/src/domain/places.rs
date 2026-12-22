//! Towns and cities of Colombia to place a project: the centre of each, its
//! department and its altitude. They only set where the site is; the advisor
//! then moves the point to the building on the map. The climate comes from the
//! weather service for that point, or offline from the few cities that have
//! averages (see [`super::climate::city_presets`]).

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    pub name: &'static str,
    pub department: &'static str,
    pub lat: f64,
    pub lon: f64,
    /// Altitude of the town centre (m above sea level).
    pub altitude_m: f64,
}

/// What the map calls a point.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NamedPoint {
    /// The building, business or spot at the point, when the map names it.
    pub name: Option<String>,
    /// Neighbourhood, industrial area or rural district.
    pub locality: Option<String>,
    /// Nearest road and number, with the locality. Approximate: it is the closest one mapped.
    pub address: String,
    pub municipality: Option<String>,
    pub department: Option<String>,
}

/// How far from the centre of a town its municipality may reach (km).
const TOWN_REACH_KM: f64 = 40.0;

/// Distance between two close points (km), on a flat Earth.
fn distance_km(a: (f64, f64), b: (f64, f64)) -> f64 {
    let north = (a.0 - b.0) * 111.2;
    let east = (a.1 - b.1) * 111.2 * a.0.to_radians().cos();
    north.hypot(east)
}

/// Lower case, without accents, only the words.
fn words(name: &str) -> Vec<String> {
    let plain: String = name
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' => 'a',
            'é' => 'e',
            'í' => 'i',
            'ó' => 'o',
            'ú' | 'ü' => 'u',
            c => c,
        })
        .collect();
    plain.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(str::to_string).collect()
}

/// The town of the list that `name` speaks of ("Cartagena de Indias", "Comuna 7
/// de Barrancabermeja"), if the point is within its reach. The longest wins.
pub fn town_named(name: &str, lat: f64, lon: f64) -> Option<Place> {
    let said = words(name);
    places()
        .into_iter()
        .filter(|p| {
            let town = words(p.name);
            said.windows(town.len()).any(|w| w == town.as_slice()) && distance_km((lat, lon), (p.lat, p.lon)) <= TOWN_REACH_KM
        })
        .max_by_key(|p| p.name.len())
}

/// Department capitals and the towns where industry and warehouses gather, by name.
pub fn places() -> Vec<Place> {
    let p = |name, department, lat, lon, altitude_m| Place { name, department, lat, lon, altitude_m };
    let mut all = vec![
        // Department capitals.
        p("Bogotá", "Bogotá D. C.", 4.711, -74.072, 2600.0),
        p("Medellín", "Antioquia", 6.244, -75.581, 1495.0),
        p("Cali", "Valle del Cauca", 3.452, -76.532, 1000.0),
        p("Barranquilla", "Atlántico", 10.969, -74.781, 18.0),
        p("Cartagena", "Bolívar", 10.391, -75.479, 2.0),
        p("Cúcuta", "Norte de Santander", 7.894, -72.508, 320.0),
        p("Bucaramanga", "Santander", 7.119, -73.122, 959.0),
        p("Pereira", "Risaralda", 4.813, -75.696, 1411.0),
        p("Santa Marta", "Magdalena", 11.241, -74.199, 6.0),
        p("Ibagué", "Tolima", 4.438, -75.232, 1285.0),
        p("Villavicencio", "Meta", 4.142, -73.627, 467.0),
        p("Manizales", "Caldas", 5.070, -75.514, 2150.0),
        p("Neiva", "Huila", 2.927, -75.282, 442.0),
        p("Pasto", "Nariño", 1.214, -77.281, 2527.0),
        p("Armenia", "Quindío", 4.534, -75.681, 1551.0),
        p("Montería", "Córdoba", 8.748, -75.881, 18.0),
        p("Valledupar", "Cesar", 10.463, -73.253, 168.0),
        p("Popayán", "Cauca", 2.444, -76.615, 1760.0),
        p("Sincelejo", "Sucre", 9.304, -75.398, 213.0),
        p("Tunja", "Boyacá", 5.535, -73.368, 2782.0),
        p("Riohacha", "La Guajira", 11.544, -72.907, 5.0),
        p("Florencia", "Caquetá", 1.614, -75.606, 242.0),
        p("Quibdó", "Chocó", 5.692, -76.658, 43.0),
        p("Yopal", "Casanare", 5.337, -72.395, 350.0),
        p("Arauca", "Arauca", 7.084, -70.759, 125.0),
        p("San Andrés", "San Andrés y Providencia", 12.584, -81.701, 5.0),
        p("Mocoa", "Putumayo", 1.149, -76.648, 604.0),
        p("Leticia", "Amazonas", -4.215, -69.940, 96.0),
        p("Inírida", "Guainía", 3.865, -67.924, 100.0),
        p("San José del Guaviare", "Guaviare", 2.570, -72.642, 175.0),
        p("Mitú", "Vaupés", 1.253, -70.234, 180.0),
        p("Puerto Carreño", "Vichada", 6.189, -67.486, 51.0),
        // Around Bogotá.
        p("Soacha", "Cundinamarca", 4.579, -74.217, 2565.0),
        p("Funza", "Cundinamarca", 4.716, -74.212, 2548.0),
        p("Mosquera", "Cundinamarca", 4.706, -74.230, 2516.0),
        p("Madrid", "Cundinamarca", 4.732, -74.264, 2554.0),
        p("Facatativá", "Cundinamarca", 4.814, -74.355, 2586.0),
        p("Tocancipá", "Cundinamarca", 4.965, -73.912, 2605.0),
        p("Zipaquirá", "Cundinamarca", 5.022, -74.004, 2650.0),
        p("Chía", "Cundinamarca", 4.861, -74.033, 2564.0),
        p("Cajicá", "Cundinamarca", 4.918, -74.028, 2558.0),
        p("Girardot", "Cundinamarca", 4.303, -74.803, 289.0),
        p("Fusagasugá", "Cundinamarca", 4.337, -74.364, 1728.0),
        // Around Medellín and Antioquia.
        p("Bello", "Antioquia", 6.337, -75.558, 1450.0),
        p("Itagüí", "Antioquia", 6.172, -75.611, 1550.0),
        p("Envigado", "Antioquia", 6.171, -75.583, 1575.0),
        p("Sabaneta", "Antioquia", 6.151, -75.616, 1550.0),
        p("Rionegro", "Antioquia", 6.155, -75.374, 2125.0),
        p("Apartadó", "Antioquia", 7.883, -76.626, 25.0),
        p("Caucasia", "Antioquia", 7.983, -75.198, 50.0),
        // Valle del Cauca and Cauca.
        p("Palmira", "Valle del Cauca", 3.539, -76.303, 1001.0),
        p("Yumbo", "Valle del Cauca", 3.585, -76.495, 1000.0),
        p("Jamundí", "Valle del Cauca", 3.261, -76.540, 975.0),
        p("Candelaria", "Valle del Cauca", 3.408, -76.348, 975.0),
        p("Buenaventura", "Valle del Cauca", 3.882, -77.031, 7.0),
        p("Tuluá", "Valle del Cauca", 4.084, -76.195, 970.0),
        p("Buga", "Valle del Cauca", 3.901, -76.297, 969.0),
        p("Cartago", "Valle del Cauca", 4.747, -75.912, 917.0),
        p("Santander de Quilichao", "Cauca", 3.009, -76.484, 1071.0),
        // Coffee region.
        p("Dosquebradas", "Risaralda", 4.839, -75.668, 1410.0),
        p("La Dorada", "Caldas", 5.454, -74.664, 178.0),
        // Caribbean.
        p("Soledad", "Atlántico", 10.918, -74.766, 15.0),
        p("Malambo", "Atlántico", 10.859, -74.774, 30.0),
        p("Ciénaga", "Magdalena", 11.007, -74.247, 5.0),
        p("Magangué", "Bolívar", 9.241, -74.754, 26.0),
        p("Maicao", "La Guajira", 11.378, -72.240, 52.0),
        // Santanderes and Boyacá.
        p("Barrancabermeja", "Santander", 7.065, -73.854, 75.0),
        p("Floridablanca", "Santander", 7.064, -73.090, 925.0),
        p("Girón", "Santander", 7.068, -73.169, 777.0),
        p("Piedecuesta", "Santander", 6.988, -73.050, 1005.0),
        p("Villa del Rosario", "Norte de Santander", 7.834, -72.474, 440.0),
        p("Sogamoso", "Boyacá", 5.715, -72.933, 2569.0),
        p("Duitama", "Boyacá", 5.827, -73.034, 2530.0),
        p("Puerto Boyacá", "Boyacá", 5.976, -74.589, 145.0),
        // Tolima, Meta and Nariño.
        p("Espinal", "Tolima", 4.149, -74.884, 323.0),
        p("Acacías", "Meta", 3.987, -73.758, 525.0),
        p("Ipiales", "Nariño", 0.830, -77.644, 2898.0),
        p("Tumaco", "Nariño", 1.807, -78.765, 2.0),
    ];
    all.sort_by(|a, b| a.name.cmp(b.name));
    all
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::climate::city_presets;

    #[test]
    fn official_and_district_names_lead_to_the_town_of_the_list_only_nearby() {
        let named = |name: &str, lat, lon| town_named(name, lat, lon).map(|p| p.name);
        assert_eq!(named("Cartagena de Indias", 10.32, -75.50), Some("Cartagena"));
        assert_eq!(named("SAN JOSE DE CUCUTA", 7.90, -72.50), Some("Cúcuta"));
        assert_eq!(named("Bogotá ciudad", 4.67, -74.12), Some("Bogotá"));
        // The same name far away is another place, and part of a word is not the name.
        assert_eq!(named("Cartagena del Chairá", 1.33, -74.84), None);
        assert_eq!(named("Bellohorizonte", 6.33, -75.55), None);
        assert_eq!(named("", 6.33, -75.55), None);
    }

    #[test]
    fn every_town_is_in_colombia_once_and_the_climate_cities_are_among_them() {
        let all = places();
        let mut names: Vec<_> = all.iter().map(|p| p.name).collect();
        names.dedup();
        assert_eq!(names.len(), all.len());
        // Colombia, San Andrés and Leticia included.
        assert!(all.iter().all(|p| (-4.3..=12.7).contains(&p.lat) && (-82.0..=-66.8).contains(&p.lon) && (0.0..3100.0).contains(&p.altitude_m)));
        assert!(all.len() >= 32 + 40);
        for city in city_presets() {
            let place = all.iter().find(|p| p.name == city.name).expect(city.name);
            assert_eq!((place.lat, place.lon, place.altitude_m), (city.lat, city.lon, city.altitude_m));
        }
    }
}
