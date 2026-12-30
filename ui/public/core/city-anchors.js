// Coordinates in the local riverfront model (metres). A core is part of
// its landmark. Only the associated label may move to fit a screen edge.
export const pearl=Object.freeze({x:-308.3,z:-542.6,observation:275});
export const shanghai=Object.freeze({x:264,z:160,roof:616,crown:16});
export const bund=Object.freeze({x:-1244,z:-179,roof:89});
export const pins=[
 [pearl.x,pearl.observation,pearl.z],
 [shanghai.x,(shanghai.roof+shanghai.crown)/2,shanghai.z],
 [bund.x,bund.roof/2,bund.z]
];
