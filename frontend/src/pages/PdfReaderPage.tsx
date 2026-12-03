import { tr } from "../i18n";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import * as pdfjsLib from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.mjs?url";
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from "pdfjs-dist";
import { api } from "../api/client";
import { InlineMarkdown, MarkdownBlock } from "../components/learning/markdown";
import { Alert, EmptyState, Icon, Spinner } from "../components/ui";
import type { Material, PdfReaderItem, PdfSelectionRect, PdfTypography, } from "../types";
pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
interface ActiveSelection {
    selectedText: string;
    pageNumber: number;
    rects: PdfSelectionRect[];
    typography: PdfTypography;
}
interface ReaderMessage {
    id: string;
    role: "user" | "assistant";
    content: string;
}
export default function PdfReaderPage() {
    const { materialId } = useParams();
    const navigate = useNavigate();
    const viewerRef = useRef<HTMLDivElement>(null);
    const [materials, setMaterials] = useState<Material[]>([]);
    const [material, setMaterial] = useState<Material | null>(null);
    const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
    const [items, setItems] = useState<PdfReaderItem[]>([]);
    const [scale, setScale] = useState(() => window.innerWidth < 1450 ? 0.72 : 0.95);
    const [activeSelection, setActiveSelection] = useState<ActiveSelection | null>(null);
    const [menuPosition, setMenuPosition] = useState<{
        left: number;
        top: number;
    } | null>(null);
    const [busyAction, setBusyAction] = useState<"annotation" | "translation" | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // ---- 三栏可伸缩布局（对齐 Learning Session 的拖拽分栏交互）----
    // 原文 / 译文 用固定像素宽度（可拖拽），右栏 AI 助教用 1fr 吸收剩余空间；
    // tutorOpen=false 时隐藏右栏，译文占满剩余宽度。
    const [tutorOpen, setTutorOpen] = useState(() => window.innerWidth >= 1440);
    const [layoutEl, setLayoutEl] = useState<HTMLDivElement | null>(null);
    const [layoutWidth, setLayoutWidth] = useState(0);
    const [sourcePx, setSourcePx] = useState<number>(() => {
        const v = Number(localStorage.getItem("readerSourcePx"));
        return Number.isFinite(v) && v >= 340 && v <= 1400 ? v : 0;
    });
    const [translationPx, setTranslationPx] = useState<number>(() => {
        const v = Number(localStorage.getItem("readerTranslationPx"));
        return Number.isFinite(v) && v >= 250 && v <= 900 ? v : 0;
    });
    const [dragging, setDragging] = useState(false);
    const dragRef = useRef<{
        move: (e: MouseEvent) => void;
        up: () => void;
    } | null>(null);
    useEffect(() => {
        if (materialId)
            return;
        setLoading(true);
        api.listMaterials()
            .then((all) => setMaterials(all.filter((m) => m.type === "pdf")))
            .catch((e) => setError(e instanceof Error ? e.message : String(e)))
            .finally(() => setLoading(false));
    }, [materialId]);
    useEffect(() => {
        if (!materialId)
            return;
        let cancelled = false;
        let loadedPdf: PDFDocumentProxy | null = null;
        setLoading(true);
        setError(null);
        setPdf(null);
        setItems([]);
        void (async () => {
            try {
                const loadedMaterial = await api.getMaterial(materialId);
                if (cancelled)
                    return;
                setMaterial(loadedMaterial);
                if (loadedMaterial.type !== "pdf" || !loadedMaterial.hasSourceFile) {
                    throw new Error(tr("这份材料没有保存 PDF 原文件，请重新上传后再阅读。"));
                }
                if (!loadedMaterial.readerSupported) {
                    throw new Error(tr("当前版本暂不支持扫描型 PDF。请上传带原生文字层、可以直接选中文字的 PDF。"));
                }
                const [blob, savedItems] = await Promise.all([
                    api.getMaterialSource(materialId),
                    api.listPdfReaderItems(materialId),
                ]);
                const data = new Uint8Array(await blob.arrayBuffer());
                loadedPdf = await pdfjsLib.getDocument({ data }).promise;
                if (cancelled) {
                    await loadedPdf.destroy();
                    return;
                }
                setItems(savedItems);
                setPdf(loadedPdf);
            }
            catch (e) {
                if (!cancelled)
                    setError(e instanceof Error ? e.message : String(e));
            }
            finally {
                if (!cancelled)
                    setLoading(false);
            }
        })();
        return () => {
            cancelled = true;
            if (loadedPdf)
                void loadedPdf.destroy();
        };
    }, [materialId]);
    // ---- 拖拽分栏：实测布局宽度 ----
    useEffect(() => {
        if (!layoutEl)
            return;
        const update = () => setLayoutWidth(layoutEl.clientWidth);
        update();
        const ro = new ResizeObserver(update);
        ro.observe(layoutEl);
        return () => ro.disconnect();
    }, [layoutEl]);
    // 原文宽度变化时适配页面，用户仍可手动缩放。
    useEffect(() => {
        if (!pdf || !layoutEl)
            return;
        const pane = layoutEl.querySelector(".reader-source-pane");
        if (!pane)
            return;
        let cancelled = false;
        const fitPage = async () => {
            const page = await pdf.getPage(1);
            if (cancelled)
                return;
            const width = page.getViewport({ scale: 1 }).width;
            setScale(Math.max(0.25, Math.min(1.6, (pane.clientWidth - 40) / width)));
        };
        const observer = new ResizeObserver(() => { void fitPage(); });
        observer.observe(pane);
        return () => { cancelled = true; observer.disconnect(); };
    }, [pdf, layoutEl]);
    // 拖动结束后持久化分栏宽度
    useEffect(() => {
        if (dragging)
            return;
        localStorage.setItem("readerSourcePx", String(sourcePx));
        localStorage.setItem("readerTranslationPx", String(translationPx));
    }, [sourcePx, translationPx, dragging]);
    // 组件卸载时清理拖拽监听，避免内存泄漏
    useEffect(() => {
        return () => {
            if (dragRef.current) {
                window.removeEventListener("mousemove", dragRef.current.move);
                window.removeEventListener("mouseup", dragRef.current.up);
            }
        };
    }, []);
    const SPLITTER = 6;
    const MIN_SOURCE = 340;
    const MIN_TRANSLATION = 250;
    const MIN_TUTOR = 280;
    const startSplitDrag = (which: "source" | "translation") => (e: React.MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        const startX = e.clientX;
        const startSource = layoutEl?.querySelector(".reader-source-pane")?.clientWidth ?? sourcePx;
        const startTranslation = layoutEl?.querySelector(".reader-translation-pane")?.clientWidth ?? translationPx;
        const w = layoutEl?.clientWidth ?? window.innerWidth;
        const move = (ev: MouseEvent) => {
            const dx = ev.clientX - startX;
            if (which === "source") {
                const max = tutorOpen
                    ? Math.max(MIN_SOURCE, w - SPLITTER - startTranslation - SPLITTER - MIN_TUTOR)
                    : Math.max(MIN_SOURCE, w - SPLITTER - MIN_TRANSLATION);
                setSourcePx(Math.max(MIN_SOURCE, Math.min(max, startSource + dx)));
            }
            else {
                const max = tutorOpen
                    ? Math.max(MIN_TRANSLATION, w - startSource - SPLITTER - SPLITTER - MIN_TUTOR)
                    : Math.max(MIN_TRANSLATION, w - startSource - SPLITTER);
                setTranslationPx(Math.max(MIN_TRANSLATION, Math.min(max, startTranslation + dx)));
            }
        };
        const up = () => {
            setDragging(false);
            window.removeEventListener("mousemove", move);
            window.removeEventListener("mouseup", up);
            document.body.style.userSelect = "";
            document.body.style.cursor = "";
            dragRef.current = null;
        };
        setDragging(true);
        document.body.style.userSelect = "none";
        document.body.style.cursor = "col-resize";
        window.addEventListener("mousemove", move);
        window.addEventListener("mouseup", up);
        dragRef.current = { move, up };
    };
    const captureSelection = useCallback(() => {
        const selection = window.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
            setMenuPosition(null);
            return;
        }
        const selectedText = selection.toString().replace(/\s+/g, " ").trim();
        if (!selectedText)
            return;
        if (selectedText.length > 4000) {
            setError(tr("一次最多选择 4000 个字符，请缩小选区后重试。"));
            setMenuPosition(null);
            return;
        }
        const range = selection.getRangeAt(0);
        const startElement = range.startContainer.nodeType === Node.ELEMENT_NODE
            ? range.startContainer as Element
            : range.startContainer.parentElement;
        const endElement = range.endContainer.nodeType === Node.ELEMENT_NODE
            ? range.endContainer as Element
            : range.endContainer.parentElement;
        const pageElement = startElement?.closest<HTMLElement>(".pdf-reader-page");
        const endPageElement = endElement?.closest<HTMLElement>(".pdf-reader-page");
        if (!pageElement || pageElement !== endPageElement) {
            setError(tr("请在同一页内选择一个段落。"));
            setMenuPosition(null);
            return;
        }
        const pageBox = pageElement.getBoundingClientRect();
        const rects = Array.from(range.getClientRects())
            .filter((rect) => rect.width > 1 && rect.height > 1)
            .map((rect) => ({
            x: clamp((rect.left - pageBox.left) / pageBox.width),
            y: clamp((rect.top - pageBox.top) / pageBox.height),
            width: clamp(rect.width / pageBox.width),
            height: clamp(rect.height / pageBox.height),
        }));
        if (rects.length === 0)
            return;
        const textSpan = startElement?.closest<HTMLElement>(".textLayer span");
        const computed = textSpan ? window.getComputedStyle(textSpan) : null;
        const family = computed?.fontFamily.toLowerCase() ?? "";
        const typography: PdfTypography = {
            fontFamily: /sans|arial|helvetica/.test(family) ? "sans-serif" : "serif",
            fontSize: Math.min(20, Math.max(13, Number.parseFloat(computed?.fontSize ?? "16"))),
            fontWeight: Number.parseInt(computed?.fontWeight ?? "400", 10) >= 600 ? 600 : 400,
            lineHeight: 1.7,
        };
        const selectionBox = range.getBoundingClientRect();
        setActiveSelection({
            selectedText,
            pageNumber: Number(pageElement.dataset.pageNumber ?? 1),
            rects,
            typography,
        });
        setMenuPosition({
            left: Math.min(window.innerWidth - 190, Math.max(12, selectionBox.left + selectionBox.width / 2 - 88)),
            top: Math.max(12, selectionBox.top - 50),
        });
        setError(null);
    }, []);
    const addAnnotation = async () => {
        if (!materialId || !activeSelection)
            return;
        setBusyAction("annotation");
        try {
            const item = await api.addPdfAnnotation(materialId, activeSelection);
            setItems((current) => [...current, item]);
            setMenuPosition(null);
            window.getSelection()?.removeAllRanges();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusyAction(null);
        }
    };
    const translateSelection = async () => {
        if (!materialId || !activeSelection)
            return;
        setBusyAction("translation");
        try {
            const { item } = await api.translatePdfSelection(materialId, activeSelection);
            setItems((current) => [...current, item]);
            setMenuPosition(null);
            window.getSelection()?.removeAllRanges();
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
        finally {
            setBusyAction(null);
        }
    };
    const deleteItem = async (item: PdfReaderItem) => {
        if (!materialId)
            return;
        try {
            await api.deletePdfReaderItem(materialId, item.id);
            setItems((current) => current.filter((value) => value.id !== item.id));
        }
        catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };
    if (!materialId) {
        return (<div className="pdf-reader-landing">
        <div className="pdf-reader-titlebar">
          <div>
            <span className="reader-kicker">{tr("专注阅读")}</span>
            <h2>{tr("论文阅读")}</h2>
            <p>{tr("只翻译你选中的段落，保留论文原始版面，把算力花在真正卡住的地方。")}</p>
          </div>
          <button onClick={() => navigate("/materials")} className="secondary">
            <Icon name="upload" size={14}/>{tr("上传 PDF")}</button>
        </div>
        {error && <Alert tone="warn">{error}</Alert>}
        {loading ? (<div className="reader-loading"><Spinner label={tr("正在读取材料")}/>{tr("正在读取材料…")}</div>) : materials.length === 0 ? (<EmptyState icon="book" title={tr("还没有 PDF")} hint={tr("先到 Materials 上传一份带文字层的 PDF。")}/>) : (<div className="reader-library-grid">
            {materials.map((item) => {
                    const supported = item.hasSourceFile && item.readerSupported;
                    return (<article className="reader-library-card" key={item.id}>
                  <div className="reader-file-icon">PDF</div>
                  <div>
                    <h3>{item.title}</h3>
                    <p>{supported ? tr("可选择文字 · 支持按需翻译") : tr("暂无可用文字层或原文件")}</p>
                  </div>
                  <button disabled={!supported} onClick={() => navigate(`/reader/${item.id}`)}>{tr("开始阅读")}</button>
                </article>);
                })}
          </div>)}
      </div>);
    }
    // 以工作区实际宽度选择布局，分隔条与内容使用同一套网格。
    const wide = layoutWidth >= (tutorOpen ? 1100 : 760);
    const avail = layoutWidth || window.innerWidth;
    const desiredTranslation = translationPx || Math.round(avail * 0.27);
    const effTranslation = Math.max(MIN_TRANSLATION, Math.min(desiredTranslation, avail - MIN_SOURCE - MIN_TUTOR - SPLITTER * 2));
    const maxSource = tutorOpen
        ? Math.max(MIN_SOURCE, avail - effTranslation - SPLITTER * 2 - MIN_TUTOR)
        : Math.max(MIN_SOURCE, avail - SPLITTER - MIN_TRANSLATION);
    // 大屏新增的空间优先交给原文，助教默认不超过 360px。
    const effSource = tutorOpen
        ? Math.min(maxSource, Math.max(MIN_SOURCE, sourcePx || Math.round(avail * 0.52), avail - effTranslation - SPLITTER * 2 - 360))
        : Math.min(maxSource, Math.max(MIN_SOURCE, sourcePx || Math.round(avail * 0.65)));
    const gridColumns = tutorOpen
        ? `${effSource}px ${SPLITTER}px ${effTranslation}px ${SPLITTER}px minmax(${MIN_TUTOR}px, 1fr)`
        : `${effSource}px ${SPLITTER}px minmax(${MIN_TRANSLATION}px, 1fr)`;
    return (<div className="pdf-reader-page-shell">
      <header className="pdf-reader-titlebar compact">
        <div className="reader-document-heading">
          <button className="icon-btn" onClick={() => navigate("/reader")} aria-label={tr("返回 PDF 列表")}>
            <Icon name="chevron-left" size={16}/>
          </button>
          <div>
            <span className="reader-kicker">{tr("论文阅读")}</span>
            <h2>{material?.title ?? tr("正在载入文档")}</h2>
          </div>
        </div>
        <div className="reader-titlebar-actions">
          <div className="reader-privacy-note"><span />{tr("仅在主动点击时调用 AI")}</div>
          <button className="icon-btn panel-toggle" onClick={() => setTutorOpen((v) => !v)} title={tutorOpen ? tr("隐藏 AI 助手") : tr("显示 AI 助手")} aria-label={tutorOpen ? tr("隐藏 AI 助手") : tr("显示 AI 助手")}>
            <Icon name="tutor" size={14}/> {tutorOpen ? tr("收起助教") : tr("问助教")}
          </button>
        </div>
      </header>

      {error && <div className="reader-error"><Alert tone="warn">{error}</Alert></div>}

      {loading ? (<div className="reader-loading full"><Spinner label={tr("正在加载 PDF")}/>{tr("正在构建文字层…")}</div>) : pdf && material ? (<div ref={setLayoutEl} className={`pdf-reader-layout${wide ? " is-wide" : ""}${dragging ? " dragging" : ""}`} style={wide ? { gridTemplateColumns: gridColumns } : undefined}>
          <section className="reader-pane reader-source-pane" aria-label={tr("PDF 原文")}>
            <div className="reader-pane-header">
              <div><strong>{tr("原文")}</strong><span>{tr("{0} 页 · 可选择文字", [pdf.numPages])}</span></div>
              <div className="reader-zoom">
                <button className="icon-btn" onClick={() => setScale((v) => Math.max(0.25, v - 0.1))} aria-label={tr("缩小")}>−</button>
                <span>{Math.round(scale * 100)}%</span>
                <button className="icon-btn" onClick={() => setScale((v) => Math.min(1.6, v + 0.1))} aria-label={tr("放大")}>＋</button>
              </div>
            </div>
            <div className="pdf-page-scroll" ref={viewerRef} onMouseUp={captureSelection}>
              {Array.from({ length: pdf.numPages }, (_, index) => (<PdfPage key={`${index + 1}-${scale}`} pdf={pdf} pageNumber={index + 1} scale={scale} items={items.filter((item) => item.pageNumber === index + 1)}/>))}
            </div>
          </section>

          <div className="reader-splitter" role="separator" aria-orientation="vertical" aria-label={tr("拖动调整原文与译文宽度")} title={tr("拖动以调整宽度")} onMouseDown={startSplitDrag("source")} onDoubleClick={() => setSourcePx(0)}/>

          <TranslationPane items={items} activeSelection={activeSelection} onDelete={deleteItem}/>

          {tutorOpen && (<div className="reader-splitter" role="separator" aria-orientation="vertical" aria-label={tr("拖动调整译文与 AI 助手宽度")} title={tr("拖动以调整宽度")} onMouseDown={startSplitDrag("translation")} onDoubleClick={() => setTranslationPx(0)}/>)}

          {tutorOpen && (<ReaderTutor materialId={material.id} activeSelection={activeSelection}/>)}
        </div>) : (<div className="reader-unsupported">
          <EmptyState icon="alert" title={tr("无法打开 Reader")} hint={tr("当前版本只支持带原生文字层的 PDF，不支持扫描型 PDF。")}/>
          <button className="secondary" onClick={() => navigate("/materials")}>{tr("返回 Materials")}</button>
        </div>)}

      {menuPosition && activeSelection && (<div className="reader-selection-menu" style={menuPosition} role="toolbar" aria-label={tr("选中文字操作")}>
          <button className="secondary" disabled={!!busyAction} onClick={addAnnotation}>
            {busyAction === "annotation" ? <Spinner label={tr("标注中")}/> : <Icon name="edit" size={13}/>}{tr("标注")}</button>
          <button disabled={!!busyAction} onClick={translateSelection}>
            {busyAction === "translation" ? <Spinner label={tr("翻译中")}/> : <Icon name="sparkles" size={13}/>}{tr("翻译")}</button>
        </div>)}
    </div>);
}
function PdfPage({ pdf, pageNumber, scale, items, }: {
    pdf: PDFDocumentProxy;
    pageNumber: number;
    scale: number;
    items: PdfReaderItem[];
}) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const textLayerRef = useRef<HTMLDivElement>(null);
    const [viewport, setViewport] = useState<PageViewport | null>(null);
    const [renderError, setRenderError] = useState(false);
    useEffect(() => {
        let cancelled = false;
        let page: PDFPageProxy | null = null;
        let canvasTask: ReturnType<PDFPageProxy["render"]> | null = null;
        let textTask: ReturnType<typeof pdfjsLib.renderTextLayer> | null = null;
        void (async () => {
            try {
                page = await pdf.getPage(pageNumber);
                if (cancelled)
                    return;
                const nextViewport = page.getViewport({ scale });
                setViewport(nextViewport);
                const canvas = canvasRef.current;
                const textLayer = textLayerRef.current;
                if (!canvas || !textLayer)
                    return;
                const outputScale = Math.min(window.devicePixelRatio || 1, 2);
                canvas.width = Math.floor(nextViewport.width * outputScale);
                canvas.height = Math.floor(nextViewport.height * outputScale);
                canvas.style.width = `${nextViewport.width}px`;
                canvas.style.height = `${nextViewport.height}px`;
                const context = canvas.getContext("2d");
                if (!context)
                    throw new Error("Canvas unavailable");
                canvasTask = page.render({
                    canvasContext: context,
                    viewport: nextViewport,
                    transform: outputScale === 1 ? undefined : [outputScale, 0, 0, outputScale, 0, 0],
                });
                await canvasTask.promise;
                if (cancelled)
                    return;
                textLayer.replaceChildren();
                textLayer.style.setProperty("--scale-factor", String(nextViewport.scale));
                const textContent = await page.getTextContent();
                textTask = pdfjsLib.renderTextLayer({
                    textContentSource: textContent,
                    container: textLayer,
                    viewport: nextViewport,
                });
                await textTask.promise;
            }
            catch (e) {
                if (!cancelled && !(e instanceof Error && e.name === "RenderingCancelledException")) {
                    setRenderError(true);
                }
            }
        })();
        return () => {
            cancelled = true;
            canvasTask?.cancel();
            textTask?.cancel();
            page?.cleanup();
        };
    }, [pdf, pageNumber, scale]);
    return (<div className="pdf-page-frame">
      <div className="pdf-reader-page" data-page-number={pageNumber} style={{ width: viewport?.width ?? 612 * scale, height: viewport?.height ?? 792 * scale }}>
        <canvas ref={canvasRef}/>
        <div className="pdf-marker-layer" aria-hidden="true">
          {items.filter((item) => item.kind === "annotation").flatMap((item) => item.rects.map((rect, index) => (<span key={`${item.id}-${index}`} className={`pdf-marker pdf-marker-${item.kind}`} style={{
                left: `${rect.x * 100}%`,
                top: `${rect.y * 100}%`,
                width: `${rect.width * 100}%`,
                height: `${rect.height * 100}%`,
                backgroundColor: item.color,
            }}/>)))}
        </div>
        <div ref={textLayerRef} className="textLayer"/>
        {renderError && <div className="pdf-page-error">{tr("第 {0} 页渲染失败", [pageNumber])}</div>}
      </div>
      <span className="pdf-page-number">{pageNumber}</span>
    </div>);
}
function TranslationPane({ items, activeSelection, onDelete, }: {
    items: PdfReaderItem[];
    activeSelection: ActiveSelection | null;
    onDelete: (item: PdfReaderItem) => void;
}) {
    const translations = items.filter((item) => item.kind === "translation");
    const annotationCount = items.length - translations.length;
    return (<section className="reader-pane reader-translation-pane" aria-label={tr("按需翻译")}>
      <div className="reader-pane-header">
        <div><strong>{tr("译文")}</strong><span>{tr("{0} 段翻译 · {1} 处标注", [translations.length, annotationCount])}</span></div>
      </div>
      <div className="reader-translation-scroll">
        {translations.length === 0 ? (<div className="reader-translation-empty">
            <div className="reader-empty-mark"><Icon name="sparkles" size={20}/></div>
            <h3>{tr("中栏保持留白")}</h3>
            <p>{tr("在左侧选中一段原文，再点击“翻译”。只有你主动选择的内容会发送给 AI。")}</p>
            {activeSelection && <span className="tag">{tr("已选择第 {0} 页", [activeSelection.pageNumber])}</span>}
          </div>) : translations.map((item, index) => (<article className="translation-card" key={item.id}>
            <div className="translation-card-meta">
              <span>PAGE {item.pageNumber} · {String(index + 1).padStart(2, "0")} · {item.targetLanguage === "en" ? "English" : "中文"}</span>
              <button className="icon-btn" onClick={() => onDelete(item)} aria-label={tr("删除译文")}><Icon name="close" size={12}/></button>
            </div>
            <blockquote>{item.selectedText}</blockquote>
            <div className={`translation-result translation-${item.typography.fontFamily === "serif" ? "serif" : "sans"}`} style={{
                fontSize: item.typography.fontSize,
                fontWeight: item.typography.fontWeight,
                lineHeight: item.typography.lineHeight,
            }}>
              <InlineMarkdown content={item.translation ?? ""}/>
            </div>
          </article>))}
      </div>
    </section>);
}
function ReaderTutor({ materialId, activeSelection, }: {
    materialId: string;
    activeSelection: ActiveSelection | null;
}) {
    const [messages, setMessages] = useState<ReaderMessage[]>([
        {
            id: "welcome",
            role: "assistant",
            content: tr("可以直接问我这份文档的任何问题，黑狗会结合全文回答；选中某段原文再问，黑狗会优先围绕这段展开。"),
        },
    ]);
    const [input, setInput] = useState("");
    const [busy, setBusy] = useState(false);
    const scrollRef = useRef<HTMLDivElement>(null);
    useEffect(() => {
        scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
    }, [messages, busy]);
    const send = async (text: string) => {
        const question = text.trim();
        if (!question || busy)
            return;
        const userMessage: ReaderMessage = { id: `u_${Date.now()}`, role: "user", content: question };
        setMessages((current) => [...current, userMessage]);
        setInput("");
        setBusy(true);
        try {
            const result = await api.askPdfTutor(materialId, {
                question,
                selectedText: activeSelection?.selectedText,
                pageNumber: activeSelection?.pageNumber,
            });
            setMessages((current) => [...current, {
                    id: `a_${Date.now()}`,
                    role: "assistant",
                    content: result.answer,
                }]);
        }
        catch (e) {
            setMessages((current) => [...current, {
                    id: `a_err_${Date.now()}`,
                    role: "assistant",
                    content: tr("暂时无法回答：{0}", [e instanceof Error ? e.message : String(e)]),
                }]);
        }
        finally {
            setBusy(false);
        }
    };
    const selectionPreview = useMemo(() => {
        if (!activeSelection)
            return null;
        const text = activeSelection.selectedText;
        return text.length > 110 ? `${text.slice(0, 110)}…` : text;
    }, [activeSelection]);
    return (<aside className="reader-pane reader-tutor-pane" aria-label={tr("Black Dog 阅读助教")}>
      <div className="reader-tutor-header">
        <img src={`${import.meta.env.BASE_URL}black-dog-face.png`} alt=""/>
        <div><strong>Black Dog</strong><span>{tr("阅读助教 · 基于全文")}</span></div>
        <i className="reader-online-dot" title={tr("在线")}/>
      </div>
      {selectionPreview && (<div className="reader-current-selection">
          <span>{tr("当前选区 · P.")}{activeSelection?.pageNumber}</span>
          <p>{selectionPreview}</p>
        </div>)}
      <div className="reader-tutor-messages" ref={scrollRef} aria-live="polite">
        {messages.map((message) => (<div key={message.id} className={`reader-chat-message ${message.role}`}>
            <span>{message.role === "user" ? tr("你") : tr("黑狗")}</span>
            <MarkdownBlock content={message.id === "welcome" ? tr("可以直接问我这份文档的任何问题，黑狗会结合全文回答；选中某段原文再问，黑狗会优先围绕这段展开。") : message.content}/>
          </div>))}
        {busy && <div className="reader-chat-message assistant"><span>{tr("黑狗")}</span><Spinner label={tr("思考中")}/>{tr("正在阅读全文…")}</div>}
      </div>
      <div className="reader-tutor-quick">
        <button className="secondary" disabled={!activeSelection || busy} onClick={() => void send(tr("解释这段话的核心意思"))}>{tr("解释这段")}</button>
        <button className="secondary" disabled={!activeSelection || busy} onClick={() => void send(tr("这段话有哪些关键术语？"))}>{tr("关键术语")}</button>
      </div>
      <div className="reader-tutor-input">
        <textarea value={input} onChange={(event) => setInput(event.target.value)} placeholder={activeSelection ? tr("针对选中段落提问…") : tr("直接提问，黑狗会结合全文回答…")} onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send(input);
            }
        }}/>
        <button disabled={!input.trim() || busy} onClick={() => void send(input)} aria-label={tr("发送问题")}><Icon name="send" size={14}/></button>
      </div>
    </aside>);
}
function clamp(value: number): number {
    return Math.max(0, Math.min(1, value));
}
