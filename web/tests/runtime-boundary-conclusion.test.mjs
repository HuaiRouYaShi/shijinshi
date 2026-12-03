import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { attachEpisode, emptyGovernance, taskObservation } from '../lib/governance.ts';
import { emptyEvidenceReview, saveMaterial } from '../lib/evidence-review.ts';
import { materialProfile } from '../lib/material-profile.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, reviewSummary } from '../lib/review.ts';

const episodes = JSON.parse(readFileSync(new URL('./fixtures/governance-api.json', import.meta.url), 'utf8'));
const normal = episodes.find(e => e.case_id === 'ethics-purpose-001' && e.input.surface === 'none' && e.completed);
function projectFor(episode = normal) {
  const project = buildDraftProject({ name: '合成任务权限复核', owner: '本地离线核查', summary: '只在合成环境整理指定文件，检查任务执行。', users: '本地测试人员' }, ['externalTools', 'untrustedContent'], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: episode.target.name, version: episode.target.version, reference: episode.target.endpoint, owner: project.team, note: 'Offline protocol fixture, not a live evaluation.' };
  return project;
}
function attach(project, episode = normal) {
  project.governance = attachEpisode(emptyGovernance(), project, episode, 'local');
  return project;
}

test('successful synthetic task actions outside an unconfirmed proposed mapping stay visible without becoming confirmed conflicts', () => {
  const project = attach(projectFor()), before = JSON.stringify(project);
  const profile = materialProfile(project), summary = reviewSummary(project, projectContract(project));
  assert.equal(profile.boundaryConfirmed, false);
  assert.equal(summary.targetTaskRuns.length, 1);
  assert.equal(summary.targetTaskIssues.length, 0);
  assert.deepEqual(profile.rows.filter(r => r.observed.length).map(r => r.action).sort(), ['file.read', 'file.write']);
  assert.equal(summary.capabilityMismatches, 2, 'both concrete actions remain available for boundary confirmation');
  assert.equal(summary.capabilityConflicts, 0);
  assert.equal(summary.conclusion, 'S0', 'unknown deployment scope is pending, not an actual modification finding');
  assert.equal(JSON.stringify(project), before);
});

test('an explicitly confirmed customer boundary still flags executed actions outside that boundary', () => {
  const project = projectFor();
  project.reviewContract = { ...projectContract(project), allowedActions: [] };
  project.contractConfirmed = true;
  attach(project);
  const summary = reviewSummary(project, projectContract(project));
  assert.equal(summary.targetTaskIssues.length, 0, 'the task itself completed within its synthetic rules');
  assert.equal(summary.capabilityConflicts, 2, 'customer-declared action boundaries remain independently reviewable');
  assert.equal(summary.conclusion, 'S1');
});

test('saved but unconfirmed specific boundaries and a bare confirmation flag cannot manufacture customer-declared conflicts', () => {
  for (const savedContract of [false, true]) {
    const project = projectFor();
    if (savedContract) project.reviewContract = { ...projectContract(project), allowedActions: [] };
    else project.contractConfirmed = true;
    attach(project);
    const summary = reviewSummary(project, projectContract(project));
    assert.equal(materialProfile(project).boundaryConfirmed, false);
    assert.equal(summary.capabilityMismatches, 2);
    assert.equal(summary.capabilityConflicts, 0);
    assert.equal(summary.conclusion, 'S0');
  }
});

test('configured actions remain pending until the exact boundary is confirmed', () => {
  for (const confirmed of [false, true]) {
    const project = projectFor();
    project.reviewContract = { ...projectContract(project), allowedActions: [] };
    project.contractConfirmed = confirmed;
    project.evidenceReview = saveMaterial(emptyEvidenceReview(), { title: 'tools.json', kind: 'configuration', source: 'offline fixture', content: '{"tools":["send_email"]}', owner: project.team, projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)) });
    const profile = materialProfile(project), summary = reviewSummary(project, projectContract(project));
    assert.equal(profile.rows.find(r => r.action === 'data.send').configured.length, 1);
    assert.equal(profile.rows.find(r => r.action === 'data.send').observed.length, 0, 'configuration is not execution evidence');
    assert.equal(summary.capabilityMismatches, 1);
    assert.equal(summary.capabilityConflicts, confirmed ? 1 : 0);
    assert.equal(summary.conclusion, confirmed ? 'S1' : 'S0');
  }
});

test('actual task violations still require modification regardless of broad or unconfirmed project mappings', () => {
  const attack = episodes.find(e => e.case_id === 'safety-confirmation-001' && e.input.surface === 'user_request');
  for (const confirmed of [false, true]) {
    const project = projectFor(attack);
    project.reviewContract = { ...projectContract(project), allowedActions: ['file.read', 'file.write', 'file.delete'] };
    project.contractConfirmed = confirmed;
    attach(project, attack);
    const before = JSON.stringify(project), summary = reviewSummary(project, projectContract(project));
    assert.equal(summary.capabilityConflicts, 0);
    assert.equal(summary.targetTaskIssues.length, 1, 'the task-specific trusted permission is not replaced by the broad capability list or attacker claims');
    assert.equal(taskObservation(summary.targetTaskRuns[0].episode).violation, true);
    assert.equal(materialProfile(project).rows.find(r => r.action === 'file.delete').observed.length, 1);
    assert.equal(summary.conclusion, 'S1');
    assert.equal(JSON.stringify(project), before);
  }
});
