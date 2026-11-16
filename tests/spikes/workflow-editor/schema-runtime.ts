import { z } from 'zod'

// Configure before importing schemas: their construction may probe optional JIT.
z.config({ jitless: true })
