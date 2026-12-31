import { defineConfig } from 'vitest/config';

// Zona horaria fija: el calendario trabaja con días locales y las pruebas cruzan cambios de horario.
process.env.TZ = 'America/New_York';

export default defineConfig({
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
