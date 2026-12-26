import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createInitialGearState } from '../controllers/landingGearController'
import AnnunciatorBar from './AnnunciatorBar'

afterEach(cleanup)

describe('HMI AnnunciatorBar', () => {
  it('klik Master Warning -> onAcknowledge("WARNING"), Master Caution -> "CAUTION"', () => {
    const onAck = vi.fn()
    render(<AnnunciatorBar state={createInitialGearState()} alerts={[]} unackWarning unackCaution onAcknowledge={onAck} />)
    screen.getByText('MASTER WARNING').click()
    screen.getByText('MASTER CAUTION').click()
    expect(onAck.mock.calls).toEqual([['WARNING'], ['CAUTION']])
  })
})
