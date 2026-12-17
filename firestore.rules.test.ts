/**
 * Security rules test suite for the "Dirty Dozen" adversarial payloads.
 * Run against the Firebase Firestore Emulator with @firebase/rules-unit-testing.
 */
import { readFileSync } from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';

function validResume(ownerId: string, overrides: Record<string, unknown> = {}) {
  return {
    ownerId,
    sourceFileName: 'jordan_vance.pdf',
    sourceMimeType: 'application/pdf',
    sourceFileSize: 42000,
    fullName: 'Jordan Vance',
    headline: 'Senior Frontend Engineer',
    email: 'jordan@example.com',
    phone: '+1 415 555 0100',
    location: 'Seattle, WA',
    links: ['https://github.com/jordanvance'],
    summary: 'Frontend engineer with 7 years building web applications.',
    totalYearsExperience: 7,
    seniorityLevel: 'Senior',
    skills: [{ name: 'TypeScript', category: 'Technical', yearsMentioned: 6 }],
    skillNames: ['typescript'],
    experience: [
      {
        company: 'Northwind',
        role: 'Senior Engineer',
        location: 'Seattle, WA',
        startDate: '2021-01',
        endDate: 'Present',
        isCurrent: true,
        durationMonths: 60,
        highlights: ['Led dashboard redesign'],
      },
    ],
    education: [
      {
        institution: 'University of Washington',
        degree: 'B.S.',
        field: 'Computer Science',
        graduationDate: '2018',
      },
    ],
    certifications: [],
    spokenLanguages: ['English'],
    reviewStage: 'new',
    notes: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

export async function runDirtyDozenTests() {
  const testEnv: RulesTestEnvironment = await initializeTestEnvironment({
    projectId: 'docket-rules-test',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
    },
  });

  try {
    const alice = testEnv.authenticatedContext('alice', { email_verified: true }).firestore();
    const bob = testEnv.authenticatedContext('bob', { email_verified: true }).firestore();
    const unverified = testEnv.authenticatedContext('eve', { email_verified: false }).firestore();
    const anon = testEnv.unauthenticatedContext().firestore();

    // Seed valid resume owned by Alice
    await assertSucceeds(setDoc(doc(alice, 'resumes', 'res_1'), validResume('alice')));
    await assertSucceeds(getDoc(doc(alice, 'resumes', 'res_1')));
    await assertSucceeds(getDocs(query(collection(alice, 'resumes'), where('ownerId', '==', 'alice'))));

    // 1. Unauthenticated read
    await assertFails(getDoc(doc(anon, 'resumes', 'res_1')));
    // 2. Cross-tenant PII read
    await assertFails(getDoc(doc(bob, 'resumes', 'res_1')));
    // 3. Blanket unfiltered list scrape
    await assertFails(getDocs(collection(bob, 'resumes')));
    // 4. Unverified email create
    await assertFails(setDoc(doc(unverified, 'resumes', 'res_unv'), validResume('eve')));
    // 5. Identity spoofing on create
    await assertFails(setDoc(doc(alice, 'resumes', 'res_spoof'), validResume('bob')));
    // 6. Shadow/ghost field injection
    await assertFails(
      setDoc(doc(alice, 'resumes', 'res_ghost'), validResume('alice', { isAdmin: true }))
    );
    // 7. Forged client timestamp
    await assertFails(
      setDoc(
        doc(alice, 'resumes', 'res_ts'),
        validResume('alice', { createdAt: Timestamp.fromMillis(1700000000000) })
      )
    );
    // 8. Path ID poisoning (129 chars)
    await assertFails(setDoc(doc(alice, 'resumes', 'a'.repeat(129)), validResume('alice')));
    // 9. Ownership transfer on update
    await assertFails(
      updateDoc(doc(alice, 'resumes', 'res_1'), { ownerId: 'bob', updatedAt: serverTimestamp() })
    );
    // 10. Immutable field tamper
    await assertFails(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        sourceFileName: 'tampered.pdf',
        updatedAt: serverTimestamp(),
      })
    );
    // 11. Value poisoning on allowed field
    await assertFails(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        reviewStage: 'hired',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        notes: 'x'.repeat(4001),
        updatedAt: serverTimestamp(),
      })
    );
    // 12. Array overflow and malformed element
    await assertFails(
      setDoc(
        doc(alice, 'resumes', 'res_arr'),
        validResume('alice', {
          skills: Array.from({ length: 41 }, (_, i) => ({
            name: `Skill${i}`,
            category: 'Technical',
            yearsMentioned: 1,
          })),
        })
      )
    );
    await assertFails(
      setDoc(doc(alice, 'resumes', 'res_bad_el'), validResume('alice', { skills: [123] }))
    );

    // Valid updates succeed
    await assertSucceeds(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        reviewStage: 'shortlisted',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        notes: 'Strong systems background.',
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        headline: 'Ingénieur Frontend Senior',
        sourceLanguage: 'en',
        contentLanguage: 'fr',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(alice, 'resumes', 'res_1'), {
        contentLanguage: 'de',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(unverified, 'resumes', 'res_1'), {
        reviewStage: 'reviewed',
        updatedAt: serverTimestamp(),
      })
    );
  } finally {
    await testEnv.cleanup();
  }
}
