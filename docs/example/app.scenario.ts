import { scenario } from '@wearjs/testing'

export default scenario({
  name: 'a tap adds a cup',
  steps: [
    async t => {
      t.equal(t.get('progressRing').label, '3 of 8')
      await t.tap(t.get('button', 'Add a cup'))
      t.equal(t.get('progressRing').label, '4 of 8')
    },
  ],
})
