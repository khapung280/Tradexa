import { PythonRandom } from "../src/trader-timemachine/rng.js";

const rng = new PythonRandom(19);
const draws = Array.from({ length: 8 }, () => rng.randint(-2, 2));
const choice = rng.choice([...Array(59).keys()]);
console.log(JSON.stringify({ draws, choice }));
