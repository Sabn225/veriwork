// A copy of an object without the named keys (used where a field must be left out of a hash or a public view).
export const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));
