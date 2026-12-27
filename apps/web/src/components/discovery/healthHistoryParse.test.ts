import { describe, expect, it } from 'vitest';
import { isHealthFile, parseHealthHistory } from './healthHistoryParse';

const xml = `<?xml version="1.0"?><HealthData locale="en_US">
<Me HKCharacteristicTypeIdentifierDateOfBirth="1990-01-01" HKCharacteristicTypeIdentifierBloodType="HKBloodTypeAPositive"/>
<Record type="HKQuantityTypeIdentifierBodyMass" sourceName="Scale" startDate="2024-03-01 08:00:00 -0800" value="81.2"/>
<Record type="HKQuantityTypeIdentifierHeartRate" sourceName="Watch" startDate="2024-03-01 08:01:00 -0800" value="62"/>
<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Phone" startDate="2024-03-01 09:00:00 -0800" value="8431"/>
<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2024-03-01 23:00:00 -0800" value="HKCategoryValueSleepAnalysisAsleepCore"/>
<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="31" durationUnit="min" sourceName="Watch" startDate="2024-03-02 07:00:00 -0800"/>
<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="28" durationUnit="min" sourceName="Watch" startDate="2024-03-09 07:00:00 -0800"/>
<Workout workoutActivityType="HKWorkoutActivityTypeCycling" duration="55" durationUnit="min" sourceName="Watch" startDate="2024-03-16 07:00:00 -0800"/>
<Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="31" durationUnit="min" sourceName="Watch" startDate="2024-03-02 07:00:00 -0800"/>
</HealthData>`;

describe('parseHealthHistory (Apple)', () => {
  it('aggregates eras only; sensitive values never become lore', () => {
    const r = parseHealthHistory('export.xml', xml);
    expect(isHealthFile('export.xml', xml)).toBe(true);
    expect(r.provenance).toBe('import:apple-health');
    expect(r.entries).toHaveLength(1);
    const text = r.entries[0].text;
    expect(text).toContain('3 recorded workouts');
    expect(text).toContain('running (2)');
    for (const leak of ['81.2', '8431', '1990', 'BloodType', 'Watch', '62']) {
      expect(text).not.toContain(leak);
    }
    expect(r.ignoredSensitive).toBeGreaterThanOrEqual(2);
  });
});

describe('parseHealthHistory (Health Connect JSON)', () => {
  it('counts exercise + presence, ignores measurements', () => {
    const raw = JSON.stringify([
      { type: 'exercise_session', exerciseType: 'running', startTime: '2023-05-01T07:00:00Z' },
      { type: 'steps', startTime: '2023-05-01T09:00:00Z', count: 9000 },
      { type: 'weight', startTime: '2023-05-01T08:00:00Z', kilograms: 80 },
      { type: 'blood_pressure', startTime: '2023-05-01T08:05:00Z', systolic: 120 },
    ]);
    const r = parseHealthHistory('health-connect.json', raw);
    expect(r.provenance).toBe('import:health-connect');
    expect(r.entries[0].text).toContain('running (1)');
    expect(r.entries[0].text).not.toContain('9000');
    expect(r.entries[0].text).not.toContain('120');
  });
});
