import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createProject } from '@ograf-editor/scene-model';
import { getSouvAccID, setSouvAccID, setSouvToken } from './souvAuth';
import { blobToBase64, buildCertifiedZip } from '../state/exportPackage';
import { getExportProfile } from '@ograf-editor/codegen';
import { createTemplateThumbnail } from '../state/templateThumbnail';
import { exportProjectToCloud, listSouvAccounts, saveProjectToCloud } from './souvProjects';

// Cut the DOM-heavy state chain (fileIO/export/thumbnail pull canvas + the
// graphic runtime at module level); the account logic never touches them.
vi.mock('../state/fileIO', () => ({ openProjectFromUrl: vi.fn() }));
vi.mock('../state/exportPackage', () => ({
  blobToBase64: vi.fn(),
  buildCertifiedZip: vi.fn(),
}));
vi.mock('../state/templateThumbnail', () => ({ createTemplateThumbnail: vi.fn() }));
// Keep the real auth/account state, but pin the API base: import.meta.env is
// snapshotted at module import in vitest, so env stubbing cannot reach it.
vi.mock('./souvAuth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./souvAuth')>();
  return { ...actual, getSouvApiBase: () => 'https://api.example.test' };
});

/**
 * Regression: the Souv backend computes `UserAccount.isMe` from the member
 * row JSON, whose `id` is the member user — so it returns `isMe: true` for
 * invited accounts too. The editor must derive the personal account from
 * `userMe { id }` instead, or every selection collapses to personal.
 */
describe('listSouvAccounts personal-account derivation', () => {
  let lastRequestBody = '';

  beforeAll(() => {
    setSouvToken('test-token');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
        lastRequestBody = typeof init?.body === 'string' ? init.body : '';
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              userMe: { id: 'me-1' },
              userAccounts: [
                {
                  id: 'me-1',
                  title: 'Minha Conta',
                  isMe: true,
                  permission: { visaoEffective: { canWrite: true } },
                },
                {
                  id: 'acc-2',
                  title: 'Equipe Convidada',
                  // Backend bug shape: invited rows also arrive with isMe true.
                  isMe: true,
                  permission: { visaoEffective: { canWrite: true } },
                },
              ],
            },
          }),
        };
      }),
    );
  });

  it('marks only the login account as personal', async () => {
    const accounts = await listSouvAccounts();
    // Pin the contract that feeds the derivation: dropping `userMe` from the
    // query must fail this test, not just the real backend.
    expect(lastRequestBody).toContain('userMe');
    expect(accounts.map((account) => [account.id, account.isMe])).toEqual([
      ['me-1', true],
      ['acc-2', false],
    ]);
  });

  it('keeps an invited-account selection instead of collapsing to personal', async () => {
    setSouvAccID('acc-2', 'Equipe Convidada');
    await listSouvAccounts();
    expect(getSouvAccID()).toBe('acc-2');
    setSouvAccID(null);
  });

  // Regression (BUG SAVE): o dialogo digitava um nome mas o snapshot enviado
  // a nuvem mantinha o nome antigo, e o backend caia em 'Untitled Template'.
  // O transporte precisa encaminhar project.name em content.name.
  describe('saveProjectToCloud forwards the project name', () => {
    it('sends the typed name in content.name', async () => {
      setSouvToken('test-token');
      vi.mocked(createTemplateThumbnail).mockResolvedValue(
        new Blob(['png-bytes'], { type: 'image/png' }),
      );
      vi.mocked(blobToBase64).mockResolvedValue('cG5nLWJ5dGVz');
      if (typeof (globalThis as { btoa?: unknown }).btoa !== 'function') {
        vi.stubGlobal('btoa', (input: string) => Buffer.from(input, 'binary').toString('base64'));
      }
      let sentName: unknown;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: unknown, init?: { body?: unknown }) => {
          const body =
            typeof init?.body === 'string'
              ? (JSON.parse(init.body) as {
                  variables?: { content?: { name?: unknown } };
                })
              : null;
          sentName = body?.variables?.content?.name;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                ografProjectSave: {
                  id: 'proj-1',
                  name: sentName,
                  rev: 3,
                  hasOgs: true,
                  hasZip: false,
                  updatedAt: '2026-11-09T00:00:00.000Z',
                },
              },
            }),
          };
        }),
      );
      const saved = await saveProjectToCloud(createProject({ name: 'Tarde Nacional' }));
      expect(sentName).toBe('Tarde Nacional');
      expect(saved.name).toBe('Tarde Nacional');
    });

    it('keeps the previous behavior when no custom name was given', async () => {
      const project = createProject();
      expect(project.name).toBe('Untitled Template');
      const saved = await saveProjectToCloud(project);
      expect(saved.name).toBe('Untitled Template');
    });
  });
});

describe('Souv certified export profile', () => {
  it('publishes with the selected profile and keeps dual as the default', async () => {
    setSouvToken('test-token');
    const mockBuild = vi.mocked(buildCertifiedZip);
    mockBuild.mockResolvedValue({
      blob: new Blob(['zip']),
      fileName: 'graphic.ograf.zip',
      artifacts: { manifest: {} },
    } as Awaited<ReturnType<typeof buildCertifiedZip>>);
    vi.mocked(blobToBase64).mockResolvedValue('emlw');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: { ografPublish: { id: 'project' } } }),
      })),
    );
    const project = createProject();
    const realtime = getExportProfile('realtime');
    await exportProjectToCloud(project, undefined, { profile: realtime });
    expect(mockBuild).toHaveBeenLastCalledWith(project, expect.anything(), realtime);
    await exportProjectToCloud(project);
    expect(mockBuild).toHaveBeenLastCalledWith(
      project,
      expect.anything(),
      getExportProfile('dual'),
    );
  });
});
