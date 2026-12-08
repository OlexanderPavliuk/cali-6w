// 6-Week Strength Calisthenics Program & Athlete Profile
window.CALI_PROGRAM = {
  schemaVersion: 1,
  athlete: {
    weightKg: 60,
    background: '100 kg bench press previously, 10 strict bar muscle-ups in a row. Strengths: back & forearms.',
    baselineTestNote: '2026-12-08: 15 & 16 strict pull-ups (dead hang, zero kip) on fatigued forearms after 100 pull-ups. Limiting factor: grip/hands.',
    goal: 'Max upper-body strength & advanced leverage skills (One-Arm Pull-Up path, Front Lever, Pseudo Planche, Wall HSPU). Upper body only.',
    constraints: 'Home training. Low ceiling bar (no muscle-ups or explosive high pulls). No weighted backpack. Gear: pull-up bar, towels, wall, couch/bed/chair.'
  },

  weeks: [
    {
      num: 1,
      phase: 'Calibration',
      shortTag: 'CAL',
      badge: 'calibration',
      isDeload: false,
      isTest: false,
      summary: 'Dial in starting leverages, towel height, and lean depth while keeping 1 clean rep in reserve (RIR 1).'
    },
    {
      num: 2,
      phase: 'Build',
      shortTag: 'BLD',
      badge: 'ramp',
      isDeload: false,
      isTest: false,
      summary: 'Add reps or hold seconds over Week 1, or progress leverage once hitting the top of the range cleanly.'
    },
    {
      num: 3,
      phase: 'Build',
      shortTag: 'BLD',
      badge: 'ramp',
      isDeload: false,
      isTest: false,
      summary: 'Accumulate high-tension quality volume. Strict form, full lockout, stop at RIR 1.'
    },
    {
      num: 4,
      phase: 'Build · Peak',
      shortTag: 'PEAK',
      badge: 'ramp',
      isDeload: false,
      isTest: false,
      summary: 'Final heavy week before deload. Push clean volume on your hardest working leverages.'
    },
    {
      num: 5,
      phase: 'Deload',
      shortTag: 'DL',
      badge: 'deload',
      isDeload: true,
      isTest: false,
      summary: 'Volume cut in half: 2 working sets per exercise at the exact same leverage to clear CNS, grip, and tendon fatigue.'
    },
    {
      num: 6,
      phase: 'Test Week',
      shortTag: 'TEST',
      badge: 'test',
      isDeload: false,
      isTest: true,
      summary: 'Strict max pull-ups on fresh hands + benchmark testing across key leverage skills.'
    }
  ],

  rules: {
    targetRir: 1,
    doubleProgression: 'Hit the top of the rep/time range across all working sets at RIR ≥ 1 → increase leverage difficulty and reset to the bottom of the range.'
  },

  warmups: {
    pull: [
      { id: 'w_wrists', text: 'Wrists & forearms: circles + 15–20 hard fist squeezes' },
      { id: 'w_elbows', text: 'Elbows: 10 circles inward & 10 outward' },
      { id: 'w_shoulders', text: 'Shoulders: circles + arm swings + 12–15 external rotations (elbows tucked)' },
      { id: 'w_hang', text: 'Relaxed dead hang: 15–20 sec' },
      { id: 'w_scap', text: 'Scapular pull-ups: 8–10 strict reps' },
      { id: 'w_primer', text: 'Primer set: 4–5 clean strict pull-ups' }
    ],
    push: [
      { id: 'w_wrists_push', text: 'Wrists & forearms: circles + 15–20 hard fist squeezes + wrist rocks' },
      { id: 'w_elbows', text: 'Elbows: 10 circles inward & 10 outward' },
      { id: 'w_shoulders', text: 'Shoulders: circles + arm swings + 12–15 external rotations (elbows tucked)' }
    ]
  },

  // Weekly split: Mon (1), Tue (2), Thu (4), Fri (5)
  days: [
    {
      id: 'pull_a',
      weekdayNum: 1,
      weekdayShort: 'MON',
      title: 'Pull A',
      subtitle: 'Max Back Strength & Statics',
      type: 'pull',
      exercises: [
        {
          id: 'towel_pullups',
          name: 'Towel Pull-Ups',
          shortName: 'Towel Pull-Ups (OAP)',
          note: 'One-arm pull-up progression. Lower the assisting hand down the towel to increase load.',
          sets: 5,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 2,
          maxTarget: 4,
          targetLabel: '2–4 / arm',
          unilateral: true,
          restSec: 210,
          restLabel: '3–4 min',
          paramLabel: 'Towel grip height',
          paramPlaceholder: 'e.g. -20 cm / wrist',
          presets: ['Wrist', '-10 cm', '-20 cm', '-30 cm', '-40 cm', '2 fingers']
        },
        {
          id: 'tuck_fl',
          name: 'Tuck Front Lever',
          shortName: 'Front Lever',
          note: 'Locked elbows, depressed & retracted scapulae, torso parallel to floor.',
          sets: 4,
          deloadSets: 2,
          mode: 'hold',
          minTarget: 10,
          maxTarget: 15,
          targetLabel: '10–15 sec',
          unilateral: false,
          restSec: 210,
          restLabel: '3–4 min',
          paramLabel: 'Leverage progression',
          paramPlaceholder: 'e.g. Tuck / Single leg',
          presets: ['Tuck', 'Adv. Tuck', 'Single Leg', 'Straddle', 'Full']
        },
        {
          id: 'archer_pullups',
          name: 'Archer Pull-Ups',
          shortName: 'Archer Pull-Ups',
          note: 'Keep the assist arm straight; pull chest directly toward the working hand.',
          sets: 3,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 5,
          maxTarget: 6,
          targetLabel: '5–6 / arm',
          unilateral: true,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Assist arm leverage',
          paramPlaceholder: 'e.g. Wide / 2-finger assist',
          presets: ['Wide grip', 'Straight arm', '2-finger assist', '1s top pause']
        },
        {
          id: 'toes_to_bar',
          name: 'Strict Toes-to-Bar',
          shortName: 'Toes-to-Bar',
          note: 'Zero swing, straight knees, controlled lowering to dead hang.',
          sets: 3,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 8,
          maxTarget: 10,
          targetLabel: '8–10 reps',
          unilateral: false,
          restSec: 120,
          restLabel: '2 min',
          paramLabel: 'Tempo / form',
          paramPlaceholder: 'e.g. Strict / 1s top pause',
          presets: ['Strict straight', '1s top pause', '3s eccentric', 'Full touch']
        }
      ]
    },
    {
      id: 'push_a',
      weekdayNum: 2,
      weekdayShort: 'TUE',
      title: 'Push A',
      subtitle: 'Heavy Leverage Pressing',
      type: 'push',
      exercises: [
        {
          id: 'pseudo_planche',
          name: 'Pseudo Planche Push-Ups',
          shortName: 'Pseudo Planche',
          note: '1s pause at the bottom, full protraction at top, shoulders stacked ahead of wrists.',
          sets: 5,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 (1s pause)',
          unilateral: false,
          restSec: 210,
          restLabel: '3–4 min',
          paramLabel: 'Forward lean depth',
          paramPlaceholder: 'e.g. Mark +10 cm / fingers side',
          presets: ['Lean +5 cm', 'Lean +10 cm', 'Lean +15 cm', 'Fingers side', 'Fingers back']
        },
        {
          id: 'wall_hspu',
          name: 'Wall Handstand Push-Ups',
          shortName: 'Wall HSPU',
          note: 'Controlled descent, stack hips over wrists, avoid excessive elbow flare.',
          sets: 4,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 reps',
          unilateral: false,
          restSec: 210,
          restLabel: '3–4 min',
          paramLabel: 'Depth / hand blocks',
          paramPlaceholder: 'e.g. Floor ROM / blocks +5 cm',
          presets: ['To books', 'Floor ROM', 'Blocks +5 cm', 'Blocks +10 cm', 'Chest-to-wall']
        },
        {
          id: 'one_arm_pushups',
          name: 'One-Arm / Archer Push-Ups',
          shortName: 'OAPU / Archer',
          note: 'Rigid hollow body, square hips, zero torso twist.',
          sets: 3,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 / arm',
          unilateral: true,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Variation / foot stance',
          paramPlaceholder: 'e.g. Archer / OAPU wide',
          presets: ['Archer', 'Incline OAPU', 'OAPU wide', 'OAPU mid', 'OAPU narrow']
        },
        {
          id: 'dragon_flag',
          name: 'Dragon Flag',
          shortName: 'Dragon Flag',
          note: 'Negatives or full reps. Straight body line from shoulders to toes without arching.',
          sets: 4,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 reps',
          unilateral: false,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Variation',
          paramPlaceholder: 'e.g. Full negatives',
          presets: ['Tuck negs', '1-leg negs', 'Full negs', '1-leg full', 'Full reps']
        }
      ]
    },
    {
      id: 'pull_b',
      weekdayNum: 4,
      weekdayShort: 'THU',
      title: 'Pull B',
      subtitle: 'Low-Ceiling Strength & Grip',
      type: 'pull',
      exercises: [
        {
          id: 'lsit_pullups',
          name: 'Explosive L-Sit Pull-Ups',
          shortName: 'L-Sit Pull-Ups',
          note: 'Fast concentric drive from dead hang without hitting the ceiling; keep legs locked at 90°.',
          sets: 5,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 (explosive)',
          unilateral: false,
          restSec: 210,
          restLabel: '3–4 min',
          paramLabel: 'Leg angle / tempo',
          paramPlaceholder: 'e.g. 90° L-sit / 1s top hold',
          presets: ['90° L-sit', 'High L-sit', '1s top hold', 'Close grip']
        },
        {
          id: 'typewriter',
          name: 'Typewriter Pull-Ups',
          shortName: 'Typewriter',
          note: 'Smooth horizontal side-to-side shifts keeping chin above bar height.',
          sets: 4,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 4,
          maxTarget: 6,
          targetLabel: '4–6 shifts',
          unilateral: false,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Grip width / height',
          paramPlaceholder: 'e.g. Wide / chin strictly over',
          presets: ['Wide grip', 'Chin strictly over', '1s side pause', 'Slow shifts']
        },
        {
          id: 'tuck_fl_rows',
          name: 'Tuck Front Lever Rows',
          shortName: 'Tuck FL Rows',
          note: 'Horizontal pulling in Front Lever alignment; pull hips up toward bar.',
          sets: 3,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 5,
          maxTarget: 8,
          targetLabel: '5–8 reps',
          unilateral: false,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Leverage progression',
          paramPlaceholder: 'e.g. Tight tuck / Adv. tuck',
          presets: ['Tight tuck', 'Adv. tuck', 'Single leg', 'Straddle']
        },
        {
          id: 'grip_finisher',
          name: 'Grip: 2-Towel Pulls / 1-Arm Hang',
          shortName: 'Grip Finisher',
          note: 'Pick based on hand recovery: 2-towel pull-ups (max) or 1-arm active hang (20–30 sec).',
          sets: 3,
          deloadSets: 2,
          mode: 'hybrid',
          defaultSubMode: 'hold',
          minTarget: 20,
          maxTarget: 30,
          repsMinTarget: 6,
          repsMaxTarget: 12,
          targetLabel: 'max / 20–30 sec',
          unilateral: true,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Grip variation',
          paramPlaceholder: 'e.g. 1-Arm Hang / 2 Towels',
          presets: ['1-Arm Hang', '2 Towels', '2 Thick Towels', '1-Arm + Towel']
        }
      ]
    },
    {
      id: 'push_b',
      weekdayNum: 5,
      weekdayShort: 'FRI',
      title: 'Push B',
      subtitle: 'Shoulders, Triceps, Statics & Core',
      type: 'push',
      exercises: [
        {
          id: 'elevated_pike',
          name: 'Elevated Pike Push-Ups',
          shortName: 'Elevated Pike',
          note: 'Feet on couch or chair, hips stacked vertically over hands, head travels forward of hands.',
          sets: 4,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 6,
          maxTarget: 8,
          targetLabel: '6–8 reps',
          unilateral: false,
          restSec: 180,
          restLabel: '3 min',
          paramLabel: 'Elevation / ROM',
          paramPlaceholder: 'e.g. Feet on chair / blocks',
          presets: ['Feet on couch', 'Feet on chair', 'Hands elevated', '1s bottom pause']
        },
        {
          id: 'tiger_bend',
          name: 'Tiger Bend Push-Ups',
          shortName: 'Tiger Bend',
          note: 'Forearms to locked-arm press for raw triceps and front-delt strength.',
          sets: 4,
          deloadSets: 2,
          mode: 'reps',
          minTarget: 5,
          maxTarget: 8,
          targetLabel: '5–8 reps',
          unilateral: false,
          restSec: 150,
          restLabel: '2–3 min',
          paramLabel: 'Variation / elevation',
          paramPlaceholder: 'e.g. Floor / feet on couch',
          presets: ['Floor', 'Feet on couch', 'Wall elevated', 'Slow eccentric']
        },
        {
          id: 'planche_lean',
          name: 'Planche Lean',
          shortName: 'Planche Lean',
          note: 'Locked elbows, strong scapular protraction, posterior pelvic tilt.',
          sets: 4,
          deloadSets: 2,
          mode: 'hold',
          minTarget: 15,
          maxTarget: 20,
          targetLabel: '15–20 sec',
          unilateral: false,
          restSec: 120,
          restLabel: '2 min',
          paramLabel: 'Forward lean mark',
          paramPlaceholder: 'e.g. Mark +10 cm / toes at wall',
          presets: ['Mark +5 cm', 'Mark +10 cm', 'Mark +15 cm', 'Toes at wall', 'Fingers side']
        },
        {
          id: 'lsit_hold',
          name: 'L-Sit Hold',
          shortName: 'L-Sit Hold',
          note: 'Floor (hard shoulder depression) or hanging. Keep knees completely locked.',
          sets: 4,
          deloadSets: 2,
          mode: 'hold',
          minTarget: 15,
          maxTarget: 20,
          targetLabel: '15–20 sec',
          unilateral: false,
          restSec: 120,
          restLabel: '2 min',
          paramLabel: 'Variation',
          paramPlaceholder: 'e.g. Floor 90° / hanging',
          presets: ['Floor 90°', 'Floor high / V', 'Hanging 90°', 'Hanging high']
        }
      ]
    }
  ],

  controlTestTypes: [
    {
      id: 'strict_pullups',
      name: 'Strict Pull-Ups (Max)',
      unit: 'reps',
      placeholderVal: '16',
      placeholderDetail: 'e.g. fresh hands, dead hang'
    },
    {
      id: 'one_arm_hang',
      name: 'One-Arm Hang (Max)',
      unit: 'sec',
      placeholderVal: '25',
      placeholderDetail: 'e.g. L 25s / R 28s, active shoulder'
    },
    {
      id: 'towel_depth',
      name: 'Towel Pull-Up Depth (1–2 reps)',
      unit: 'cm',
      placeholderVal: '-30',
      placeholderDetail: 'e.g. -30 cm below bar, 2 reps L/R'
    },
    {
      id: 'front_lever_max',
      name: 'Front Lever (Max Hold)',
      unit: 'sec',
      placeholderVal: '15',
      placeholderDetail: 'e.g. Single leg / Straddle'
    },
    {
      id: 'planche_lean_max',
      name: 'Planche Lean (Max Hold)',
      unit: 'sec',
      placeholderVal: '20',
      placeholderDetail: 'e.g. Mark +15 cm past wrists'
    },
    {
      id: 'lsit_max',
      name: 'L-Sit (Max Hold)',
      unit: 'sec',
      placeholderVal: '25',
      placeholderDetail: 'e.g. Floor, locked knees'
    },
    {
      id: 'wall_hspu_max',
      name: 'Wall HSPU (Strict Max)',
      unit: 'reps',
      placeholderVal: '8',
      placeholderDetail: 'e.g. Floor ROM, zero kip'
    }
  ],

  // Preloaded baseline test from 2026-12-08
  initialControlTests: [
    {
      id: 'baseline_2026_12_08',
      typeId: 'strict_pullups',
      date: '2026-12-08',
      value: 16,
      secondaryValue: '15 & 16 reps',
      detail: 'Baseline test on not fully recovered forearms after 100 pull-ups. Limiting factor: grip/hands.',
      isBaseline: true
    }
  ],

  markers: {
    grip: [
      { id: 'fresh', label: 'Fresh', tone: 'good' },
      { id: 'pumped', label: 'Pumped', tone: 'warn' },
      { id: 'failed', label: 'Failed', tone: 'bad' }
    ],
    joints: [
      { id: 'ok', label: 'OK', tone: 'good' },
      { id: 'discomfort', label: 'Discomfort', tone: 'warn' },
      { id: 'pain', label: 'Pain', tone: 'bad' }
    ]
  }
};
