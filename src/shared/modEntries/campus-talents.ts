import type { ModDef } from '@vx/modkit/shared'
const mod: ModDef = {
  id:'campus-talents', name:'Campus Talents', author:'Maestro Leeds', version:'0.4.16', game: '>=0.9.2 <=0.9.3', scope:'anytime', defaultOn:false,
  blurb:'Spend Bond Points on six skill trees. Earn more BP at lower stats and less at higher stats. Relationships are never spent.',
  offNote:'Keeps ranks, points and savings. Stops BP rewards and skill effects. Withdraw savings before switching off.'
}
export default mod
