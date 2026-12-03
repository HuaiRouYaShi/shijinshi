"use client";

import { clearNativeRuntimeDrafts } from "./components/useRuntimeSession";
import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import { workspaceDemoProjects, type DemoProject } from "../lib/platform-demo";
import RiskModal from "./components/RiskModal";
import DeleteProjectDialog from "./components/DeleteProjectDialog";
import InfoScreen from "./screens/InfoScreen";
import BasisLibraryScreen from "./screens/BasisLibraryScreen";
import HomeScreen from "./screens/HomeScreen";
import CasesScreen from "./screens/CasesScreen";
import IntakeScreen from "./screens/IntakeScreen";
import WorkspaceScreen from "./screens/WorkspaceScreen";
import { type Screen, type SubmissionMode, type ValidationRecord, type WorkspaceView } from "./screens/model";
import { appendReviewRun, emptyReview, type ReviewRun, type ProjectReview } from "../lib/review";
import { applyProjectUpdate, projectFactsChanged, reconcileProjectScope } from "../lib/project-updates";
import { restoreProjectBackup } from "../lib/project-restore";
import { readSavedProject } from "../lib/project-storage";
import { currentModelReview } from "../lib/model-review";
import { isWorkingProject, isWorkspaceProject, defaultWorkspaceProjectId, DEFAULT_WORKSPACE_PROJECT_ID } from "../lib/project-scope";
import type { EvidenceReview } from "../lib/evidence-review";
import { parseRoute, routeHash, type Route } from "./screens/route";
import { isLocalDraft, deleteLocalProject, type DraftState } from "../lib/local-drafts";

import { readDraftDatabase, saveDraftDatabase, clearDraftDatabase, DraftConflictError } from "../lib/draft-database";
import { createProjectPersistence, mergeNativeProjectRecords } from "../lib/project-persistence";
import { mergeModelReviewSave } from './components/model-review-save';

// 草稿只保存在本机。新增结构兼容旧草稿；损坏时保留原始数据，暂停自动保存。

export default function Home() {
  const [screen, setScreen] = useState<Screen>("home");
  const [view, setView] = useState<WorkspaceView>("dashboard");
  const [draftState, setDraftState] = useState<DraftState>({ projects: workspaceDemoProjects, validation: {}, lifecycle: {} });
  const currentDraft = useRef(draftState);
  const updateDraft = useCallback((update: (current: DraftState) => DraftState): DraftState => {
    const next = update(currentDraft.current);
    currentDraft.current = next;
    setDraftState(next);
    return next;
  }, []);
  const setProjects = useCallback((change: SetStateAction<DemoProject[]>) => updateDraft(current => ({ ...current, projects: typeof change === 'function' ? change(current.projects) : change })), [updateDraft]);
  const setValidationByProject = useCallback((change: SetStateAction<DraftState['validation']>) => updateDraft(current => ({ ...current, validation: typeof change === 'function' ? change(current.validation) : change })), [updateDraft]);
  const setLifecycleConfirmed = useCallback((change: SetStateAction<DraftState['lifecycle']>) => updateDraft(current => ({ ...current, lifecycle: typeof change === 'function' ? change(current.lifecycle) : change })), [updateDraft]);
  // The factory only registers these callbacks; it does not read refs during render.
  // eslint-disable-next-line react-hooks/refs
  const [persistence] = useState(() => createProjectPersistence({ getState: () => currentDraft.current, updateState: updateDraft, saveDatabase: saveDraftDatabase, clearDatabase: clearDraftDatabase }));
  const { projects, validation: validationByProject, lifecycle: lifecycleConfirmed } = draftState;
  const [projectId, setProjectId] = useState(DEFAULT_WORKSPACE_PROJECT_ID);
  const [afterControl, setAfterControl] = useState(false);
  const [intakeMode, setIntakeMode] = useState<SubmissionMode>("guided");
  const [riskModal, setRiskModal] = useState<string | null>(null);
  const [draftsLoaded, setDraftsLoaded] = useState(false);
  const [routeApplied, setRouteApplied] = useState(false);
  const [storageMessage, setStorageMessage] = useState("");
  const [storageWritable, setStorageWritable] = useState(true);
  const [modelStorageFailed, setModelStorageFailed] = useState(false);
  const [deleteProjectId, setDeleteProjectId] = useState<string | null>(null);
  const [projectMessage, setProjectMessage] = useState("");

  const visibleProjects = projects.filter(isWorkspaceProject);
  const selectedProject = visibleProjects.find((item) => item.id === projectId);
  const project = selectedProject || visibleProjects[0] || workspaceDemoProjects[0];
  const localDraftCount = visibleProjects.filter(isLocalDraft).length;
  const projectToDelete = projects.find((item) => item.id === deleteProjectId);
  const confirmedItems = lifecycleConfirmed[projectId] ?? [];

  // 浏览器数据库只在客户端读取；旧localStorage仅作为迁移来源，读取失败时暂停写入。
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
    try {
      const raw = await readDraftDatabase();
      if (cancelled) return;
      if (raw) {
        const saved = JSON.parse(raw) as { projects?: DemoProject[]; validation?: Record<string, ValidationRecord>; lifecycle?: Record<string, string[]> };
        if (!saved || !Array.isArray(saved.projects)) throw new Error("无效草稿结构");
        const savedProjects = Array.isArray(saved.projects) ? saved.projects.map(readSavedProject).filter((item): item is DemoProject => item !== null) : [];
        if (savedProjects.length !== saved.projects.length) throw new Error("部分草稿损坏");
        if (savedProjects.length) {
          setProjects((current) => [...savedProjects, ...current.filter((item) => !savedProjects.some((saved2) => saved2.id === item.id))]);
        }
        if (saved.validation && typeof saved.validation === "object") setValidationByProject(Object.fromEntries(Object.entries(saved.validation).filter(([, value]) => value && typeof value.note === "string" && typeof value.completed === "boolean")));
        if (saved.lifecycle && typeof saved.lifecycle === "object") setLifecycleConfirmed(Object.fromEntries(Object.entries(saved.lifecycle).filter(([, value]) => Array.isArray(value) && value.every((item) => typeof item === "string"))));
      }
    } catch {
      setStorageWritable(false);
      setStorageMessage("原有草稿无法完整读取，已暂停自动保存以保留原始数据。当前工作请下载备份；修复本机存储后再恢复。");
    }
    if (!cancelled) setDraftsLoaded(true);
    };
    void load();
    return () => { cancelled = true; };
  }, [setProjects, setValidationByProject, setLifecycleConfirmed]);

  // 地址栏 → 页面状态：首次打开按 hash 定位，之后响应浏览器前进/后退。
  // 首次渲染必须与服务端一致（首页），所以定位只能在 effect 里做。
  useEffect(() => {
    const applyRoute = () => {
      const route = parseRoute(window.location.hash);
      // 非规范地址（#/intake、#/p/<项目>、已退役案例）就地改写，不新增历史记录；首页的页内锚点保留。
      const canonical = routeHash(route);
      if (window.location.hash.startsWith("#/") && window.location.hash !== canonical) window.history.replaceState(null, "", canonical);
      setScreen(route.screen);
      if (route.screen === "intake") setIntakeMode(route.mode);
      if (route.screen === "workspace") {
        setProjectId(route.projectId);
        setView(route.view);
      }
    };
    applyRoute();
    setRouteApplied(true);
    window.addEventListener("popstate", applyRoute);
    return () => window.removeEventListener("popstate", applyRoute);
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  // 页面状态 → 地址栏：状态变化时写入新的历史记录；hash 已一致时不重复写。
  useEffect(() => {
    if (!routeApplied || !draftsLoaded) return;
    const current = window.location.hash;
    if (screen === "home" && !current.startsWith("#/")) return; // 保留空 hash 与页内锚点
    const route: Route = screen === "intake"
      ? { screen, mode: intakeMode }
      : screen === "workspace"
        ? { screen, projectId, view }
        : { screen };
    const next = routeHash(route);
    if (current !== next) window.history.pushState(null, "", next);
  }, [routeApplied, draftsLoaded, screen, intakeMode, projectId, view]);

  // 只保存使用者自己建立的项目；内置检查示例不写入。
  useEffect(() => {
    if (!draftsLoaded || !storageWritable) return;
    let cancelled = false;
    void persistence.saveCurrent().then(() => {
      if (!cancelled) setStorageMessage("");
    }).catch((error) => {
      if (!cancelled) {
        if (error instanceof DraftConflictError) setStorageWritable(false);
        setStorageMessage(error instanceof DraftConflictError ? error.message : "本机保存失败，当前内容只在页面内。请立即下载项目备份后再离开。");
      }
    });
    return () => { cancelled = true; };
  }, [draftsLoaded, storageWritable, projects, validationByProject, lifecycleConfirmed, persistence]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [screen, view, projectId]);

  const goHome = () => setScreen("home");

  const enterProject = (id: string, destination: WorkspaceView = "overview") => {
    setProjectMessage("");
    setProjectId(id);
    setView(destination);
    setScreen("workspace");
    setAfterControl(false);
  };

  const startIntake = (mode: SubmissionMode = "guided") => {
    setIntakeMode(mode);
    setScreen("intake");
  };

  const createLocalDraft = (draft: DemoProject) => {
    setProjectMessage("");
    setProjects((current) => [draft, ...current]);
    setProjectId(draft.id);
    setView(draft.submissionMode === "runtime" ? "tasks" : draft.submissionMode === "documents" && !currentModelReview(draft) ? "evidence" : "report");
    setScreen("workspace");
    setAfterControl(false);
  };

  const saveRun = useCallback((run: ReviewRun) => {
    setProjects((current) => current.map((item) => item.id === run.projectId ? { ...item, review: appendReviewRun(item.review || emptyReview(), run, item.team) } : item));
    if (run.kind === "import") setValidationByProject((current) => ({ ...current, [run.projectId]: { completed: true, kind: run.kind, note: `${run.events.length}条记录；${run.result.findings.length}项命中；${run.result.unknowns.length}项无法判断。完整结果已保存。` } }));
  }, [setProjects, setValidationByProject]);
  const updateReview = (review: ProjectReview) => setProjects((current) => current.map((item) => item.id === project.id ? { ...item, review } : item));
  const updateEvidenceReview = (evidenceReview: EvidenceReview) => setProjects((current) => current.map((item) => item.id === project.id ? { ...item, evidenceReview } : item));
  const updateInput = (input: string) => setProjects((current) => current.map((item) => item.id === project.id ? { ...item, review: { ...(item.review || emptyReview()), input } } : item));
  const saveProject = (updated: DemoProject) => {
    setProjects((current) => current.map((item) => item.id === updated.id ? applyProjectUpdate(item, item.nativeRuns?.length ? mergeNativeProjectRecords(updated, item) : updated) : item));
    const previous = projects.find((item) => item.id === updated.id);
    if (previous && projectFactsChanged(previous, reconcileProjectScope(updated))) setLifecycleConfirmed((current) => ({ ...current, [updated.id]: [] }));
  };
  const persistProject = async (updated: DemoProject): Promise<void> => {
    if (!draftsLoaded || !storageWritable) throw new Error('本机草稿尚未完整读取或已暂停保存；请先下载备份并处理存储提示。运行记录仍保留在服务端。');
    try {
      await persistence.persistNativeProject(updated);
      setStorageMessage('');
    } catch (error) {
      if (error instanceof DraftConflictError) setStorageWritable(false);
      setStorageMessage(error instanceof DraftConflictError ? error.message : '测试记录尚未保存到本机项目。请检查浏览器存储权限或可用空间；可以重试读取服务端记录。');
      throw error;
    }
  };
  const checkModelStorage = async (): Promise<void> => {
    if (!draftsLoaded || !storageWritable) throw new Error('本机项目尚未完整读取或已暂停保存。请先处理存储提示；尚未发起模型分析。');
    try { await persistence.saveCurrent(); setModelStorageFailed(false); setStorageMessage(''); }
    catch (error) {
      setModelStorageFailed(true);
      if (error instanceof DraftConflictError) setStorageWritable(false);
      setStorageMessage('本机项目尚未保存，已暂停新的模型分析。请检查存储权限和可用空间。');
      throw error;
    }
  };
  const persistModelReview = async (received: DemoProject, baseline: DemoProject): Promise<void> => {
    if (!draftsLoaded || !storageWritable) throw new Error('本机存储已暂停；本次分析仍可从页面下载备份。');
    try {
      await persistence.persistUpdate(state => {
        const current = state.projects.find(item => item.id === received.id);
        if (!current) throw new Error('该项目已不在工作台，本次结果不能覆盖其他项目。');
        const updated = mergeModelReviewSave(current, received, baseline);
        return { ...state, projects: state.projects.map(item => item.id === updated.id ? updated : item) };
      });
      setModelStorageFailed(false); setStorageMessage('');
    } catch (error) {
      setModelStorageFailed(true);
      if (error instanceof DraftConflictError) setStorageWritable(false);
      setStorageMessage('本次分析尚未保存到本机项目。请在分析区重试保存或下载本次备份。');
      throw error;
    }
  };
  const restoreProject = (restored: DemoProject) => {
    if (!isWorkingProject(restored)) throw new Error("这是演示案例备份，不作为客户项目恢复。请从工作台查看当前公开案例；原备份文件仍可保留查阅。");
    const id = `LOCAL-${crypto.randomUUID()}`;
    createLocalDraft(restoreProjectBackup(restored, projects.map((item) => item.id), id));
  };

  const toggleLifecycleItem = (key: string) => setLifecycleConfirmed((current) => {
    const list = current[projectId] ?? [];
    return { ...current, [projectId]: list.includes(key) ? list.filter((item) => item !== key) : [...list, key] };
  });

  const confirmProjectDelete = async (): Promise<string | null> => {
    if (!projectToDelete || !isLocalDraft(projectToDelete)) return "这个项目已不存在或属于内置示例。";
    if (!draftsLoaded || !storageWritable) return "本机草稿尚未完整读取，暂时无法删除。请先下载备份并检查浏览器存储。";
    try {
      const next = await persistence.persistUpdate(current => deleteLocalProject({setItem: () => {}, removeItem: () => {}}, current, projectToDelete.id));
      try { clearNativeRuntimeDrafts(projectToDelete.id); } catch { setStorageMessage("项目已删除，原生测试草稿缓存未能清除，请检查浏览器存储权限。"); }
      if (project.id === projectToDelete.id) setProjectId(defaultWorkspaceProjectId(next.projects));
      setAfterControl(false);
      setRiskModal(null);
      setView("dashboard");
      setScreen("workspace");
      setProjectMessage(`已删除“${projectToDelete.name}”。`);
      requestAnimationFrame(() => document.querySelector<HTMLElement>(".dashboard-heading h1")?.focus());
      return null;
    } catch (error) {
      if (error instanceof DraftConflictError) {
        setStorageWritable(false);
        setStorageMessage(error.message);
        return error.message;
      }
      return "删除未成功，项目仍然保留。请检查浏览器存储权限后重试。";
    }
  };

  const clearLocalDrafts = async () => {
    if (!window.confirm("清除这台设备上保存的全部检查草稿？此操作不可撤销。")) return;
    try {
      clearNativeRuntimeDrafts();
      await persistence.clear({ projects: workspaceDemoProjects, validation: {}, lifecycle: {} });
    } catch {
      setStorageMessage("清除未成功，原有草稿仍保留；请检查浏览器存储权限。");
      return;
    }
    setStorageWritable(true);
    setStorageMessage("");
    setProjectId(DEFAULT_WORKSPACE_PROJECT_ID);
    setView("dashboard");
    setScreen("home");
  };

  return <>
    {storageMessage && <div className="storage-alert" role="alert">{storageMessage}</div>}
    {screen === "home" && <HomeScreen projects={visibleProjects.filter(isWorkingProject)} onHome={goHome} onStartIntake={startIntake} onEnterProject={enterProject} onInfo={setScreen} />}
    {screen === "cases" && <CasesScreen onHome={goHome} onStartIntake={startIntake} />}
    {(screen === "method" || screen === "about") && <InfoScreen screen={screen} onHome={goHome} onOpenRisk={setRiskModal} onEnterProject={enterProject} />}
    {screen === "library" && <BasisLibraryScreen onHome={goHome} onInfo={setScreen} onWorkspace={() => enterProject(defaultWorkspaceProjectId(visibleProjects), "dashboard")} />}
    {screen === "intake" && <IntakeScreen mode={intakeMode} onModeChange={setIntakeMode} onExit={goHome} onCreate={createLocalDraft} />}
    {screen === "workspace" && (!draftsLoaded || !selectedProject) && <main className="workspace-route-state">
      {!draftsLoaded ? <p role="status">正在读取本机项目…</p> : <>
        <span>试金石 · 项目检查</span>
        <h1>这台设备上未找到该项目</h1>
        <p>项目可能已删除，或保存在另一个浏览器中。请从“我的项目”选择已有项目；如有项目备份，可在工作台恢复。</p>
        <div><button className="primary-button" onClick={() => enterProject(defaultWorkspaceProjectId(visibleProjects), "dashboard")}>返回我的项目</button><button className="text-button" onClick={goHome}>返回首页</button></div>
      </>}
    </main>}
    {screen === "workspace" && draftsLoaded && selectedProject && <WorkspaceScreen
      projects={visibleProjects}
      project={project}
      view={view}
      onView={setView}
      afterControl={afterControl}
      onAfterControl={setAfterControl}
      validation={validationByProject[project.id]}
      onSaveRun={saveRun}
      onInputChange={updateInput}
      onReviewChange={updateReview}
      onEvidenceChange={updateEvidenceReview}
      onGovernanceChange={(governance) => setProjects((current) => current.map((item) => item.id === project.id ? { ...item, governance } : item))}
      onSaveProject={saveProject}
      onPersistProject={persistProject}
      onPersistModelReview={persistModelReview}
      onCheckModelStorage={checkModelStorage}
      modelStorageReady={draftsLoaded && storageWritable && !modelStorageFailed}
      onRestoreProject={restoreProject}
      confirmedItems={confirmedItems}
      onToggleLifecycle={toggleLifecycleItem}
      localDraftCount={localDraftCount}
      onClearDrafts={clearLocalDrafts}
      onDeleteProject={setDeleteProjectId}
      projectMessage={projectMessage}
      onEnterProject={enterProject}
      onStartIntake={startIntake}
      onHome={goHome}
      onOpenRisk={setRiskModal}
    />}
    <RiskModal riskId={riskModal} onClose={() => setRiskModal(null)} />
    {projectToDelete && <DeleteProjectDialog key={projectToDelete.id} name={projectToDelete.name} onConfirm={confirmProjectDelete} onClose={() => setDeleteProjectId(null)} />}
  </>;
}
