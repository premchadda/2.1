import { validateDomainEvent } from '../infrastructure/events/eventSchemas.js'

describe('Domain Event Zod Contract Schemas', () => {
  describe('test_started Event', () => {
    test('successfully validates a valid test_started payload', () => {
      const validPayload = {
        source: 'tests-engine',
        userId: 42,
        testId: 10,
        attemptId: 999
      }
      
      const validated = validateDomainEvent('test_started', validPayload)
      expect(validated.eventType).toBe('test_started')
      expect(validated.eventVersion).toBe(1)
      expect(validated.payload).toEqual(validPayload)
    })

    test('throws error for invalid test_started payload', () => {
      const invalidPayload = {
        source: 'tests-engine',
        userId: 42,
        testId: 10
        // missing attemptId
      }
      
      expect(() => validateDomainEvent('test_started', invalidPayload)).toThrow()
    })
  })

  describe('test_submitted Event', () => {
    test('successfully validates a valid test_submitted payload', () => {
      const validPayload = {
        source: 'tests',
        userId: 'user_abc',
        testId: 'test_xyz',
        attemptId: 1234,
        score: 95.5,
        totalMarks: 100
      }
      
      const validated = validateDomainEvent('test_submitted', validPayload)
      expect(validated.eventType).toBe('test_submitted')
      expect(validated.eventVersion).toBe(1)
      expect(validated.payload).toEqual(validPayload)
    })

    test('accepts finite negative and zero scores for negative-marking exams', () => {
      const payload = {
        source: 'tests',
        userId: 42,
        testId: 10,
        attemptId: 999,
        score: -5,
        totalMarks: 100
      }
      expect(validateDomainEvent('test_submitted', payload).payload.score).toBe(-5)
      expect(validateDomainEvent('test_submitted', {...payload, score: 0}).payload.score).toBe(0)
    })

    test('rejects non-finite scores and non-positive total marks', () => {
      const payload = {
        source: 'tests',
        userId: 42,
        testId: 10,
        attemptId: 999,
        score: 5,
        totalMarks: 100
      }
      for (const score of [Infinity, -Infinity, NaN]) {
        expect(() => validateDomainEvent('test_submitted', {...payload, score})).toThrow()
      }
      for (const totalMarks of [-50, 0, Infinity, NaN]) {
        expect(() => validateDomainEvent('test_submitted', {...payload, totalMarks})).toThrow()
      }
    })
  })
})
