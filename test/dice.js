// Repeatable random numbers (mulberry32), so a failure can be run again. The simple generator used before repeated itself
// after about 10,000 numbers, which made "random" tests play the same few cases over and over.
module.exports = (seed) => {
  let s = seed >>> 0;
  return (n) => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), s | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
};
