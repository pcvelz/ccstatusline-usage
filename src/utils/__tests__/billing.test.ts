import {
    describe,
    expect,
    it
} from 'vitest';

import { isApiBilling } from '../billing';

describe('isApiBilling', () => {
    it.each([
        { env: { CCSTATUSLINE_BILLING: 'api' }, expected: true },
        { env: { CCSTATUSLINE_BILLING: ' API ' }, expected: true },
        { env: { CCSTATUSLINE_BILLING: 'subscription' }, expected: false },
        { env: { CCSTATUSLINE_BILLING: '' }, expected: false },
        { env: {}, expected: false }
    ])('reads $env as $expected', ({ env, expected }) => {
        expect(isApiBilling(env)).toBe(expected);
    });

    it('reads process.env by default', () => {
        const previous = process.env.CCSTATUSLINE_BILLING;
        try {
            process.env.CCSTATUSLINE_BILLING = 'api';
            expect(isApiBilling()).toBe(true);
            delete process.env.CCSTATUSLINE_BILLING;
            expect(isApiBilling()).toBe(false);
        } finally {
            if (previous === undefined) {
                delete process.env.CCSTATUSLINE_BILLING;
            } else {
                process.env.CCSTATUSLINE_BILLING = previous;
            }
        }
    });
});
