// Every time in the trailer, in seconds. Picture and sound both read this file.
const T = {
  total: 69.5,
  scenes: { bed: [0, 3.6], entry: [3.3, 17.4], wisp: [17.1, 24.55], chat: [24.15, 45.9], days: [45.5, 50.4], morning: [50.1, 54.4], replica: [54.0, 58.2], robot: [57.8, 62.3], wink: [61.9, 64.5], end: [64.1, 69.5] },
  // [start, end] of each spoken line on the trailer's clock, and [from, to] in its recording
  her: [
    { at: 4.0, from: 0, to: 1.0 }, { at: 5.7, from: 1.95, to: 3.6 }, { at: 7.7, from: 4.25, to: 7.25 },
    { at: 11.4, from: 8.2, to: 9.7 }, { at: 13.1, from: 10.65, to: 12.7 }, { at: 15.3, from: 13.6, to: 15.5 },
    { at: 38.6, from: 17.25, to: 18.7 }, { at: 43.2, from: 19.2, to: 20.1 },
  ],
  wisp: [
    { at: 19.2, from: 0, to: 5.6 }, { at: 24.4, from: 6.75, to: 13.1 }, { at: 31.4, from: 13.95, to: 18.9 },
    { at: 36.6, from: 19.5, to: 21.1 }, { at: 44.4, from: 22.7, to: 23.7 },
  ],
  musicAt: 10.45,
};
if (typeof module !== 'undefined') module.exports = T;
