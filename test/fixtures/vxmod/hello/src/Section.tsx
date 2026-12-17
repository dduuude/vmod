import { memo, useState, type JSX } from 'react'
import { motion } from 'motion/react'
import { useModOn, useModOption } from '@vx/modkit/renderer'
import { PRONOUNS } from '@vx/modkit/shared'
import badge from './badge.png'
import './section.css'

export const Section = memo(function Section(): JSX.Element {
  const [clicks, setClicks] = useState(0)
  const on = useModOn('hello')
  return (
    <motion.section id="hello-section" className="hello-section">
      <button type="button" onClick={() => setClicks(clicks + 1)}>
        {on ? PRONOUNS.female.They : 'off'} {clicks}
      </button>
      <img src={badge} alt="" />
      <img src="vxmod://hello/assets/dot.png" alt="" />
    </motion.section>
  )
})

/** Nothing calls this, so what it uses is not what the mod uses. */
export function Unused(): boolean {
  return useModOption('hello', 'mind')
}
