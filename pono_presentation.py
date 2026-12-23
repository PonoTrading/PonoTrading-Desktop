"""Exact display-copy changes for pinned Hermes v1.0.0 assembly.

Keep provider names, command syntax, service identifiers, protocol/IPC names,
paths, and upstream credits unchanged. This is presentation-only.
"""
from pathlib import Path


def _brand(old: str, count: int):
    # Only called on the literal, reviewed anchors below.
    return old, old.replace("Hermes", "PonoTrading"), count


# The exact old/new strings and occurrence counts were inspected against the
# expanded upstream and checked-in overlay. Revalidate whenever the pin moves.
_REPLACEMENTS = {
    'apps/desktop/src/app/settings/settings-home-copy.ts': (
        _brand("        'How Hermes works for you, across every agent. Settings for a single agent live on that agent’s page.',", 1),
        _brand("        description: 'How Hermes looks, and how it gets your attention.'", 1),
        _brand("        description: 'Where your agents run, and whether Hermes is running well there.'", 1),
        _brand("      notifications: 'Alerts when Hermes needs you, and its sounds',", 1),
        _brand("      system: 'Check that Hermes is running well on this computer, and fix problems',", 1),
        _brand("        'Comment Hermes fonctionne pour vous, pour tous vos agents. Les réglages d’un seul agent se trouvent sur sa page.',", 1),
        _brand("        description: 'L’aspect de Hermes et la façon dont il attire votre attention.'", 1),
        _brand("        description: 'Où vos agents s’exécutent et si Hermes y fonctionne bien.'", 1),
        _brand("      notifications: 'Les alertes quand Hermes a besoin de vous, et ses sons',", 1),
        _brand("      system: 'Vérifiez que Hermes fonctionne bien sur cet ordinateur et corrigez les problèmes',", 1),
        _brand("        'Wie Hermes für dich arbeitet – über alle Agenten hinweg. Einstellungen für einen einzelnen Agenten findest du auf dessen Seite.',", 1),
        _brand("        description: 'Wie Hermes aussieht und wie es dich auf sich aufmerksam macht.'", 1),
        _brand("        description: 'Wo deine Agenten laufen und ob Hermes dort gut funktioniert.'", 1),
        _brand("      notifications: 'Hinweise, wenn Hermes dich braucht, und ihre Töne',", 1),
        _brand("      system: 'Prüfe, ob Hermes auf diesem Computer gut läuft, und behebe Probleme',", 1),
        _brand("        'Cómo funciona Hermes para ti, con todos tus agentes. Los ajustes de un agente individual están en su página.',", 1),
        _brand("        description: 'Cómo se ve Hermes y cómo llama tu atención.'", 1),
        _brand("        description: 'Dónde se ejecutan tus agentes y si Hermes funciona bien allí.'", 1),
        _brand("      notifications: 'Avisos cuando Hermes te necesita, y sus sonidos',", 1),
        _brand("      system: 'Comprueba que Hermes funciona bien en este ordenador y corrige problemas',", 1),
        _brand("        'すべてのエージェントに共通する Hermes の動作です。個々のエージェントの設定は、そのエージェントのページにあります。',", 1),
        _brand("        description: 'Hermes の見た目と、注意を引く方法。'", 1),
        _brand("        description: 'エージェントが動作する場所と、そこで Hermes が正常に動いているか。'", 1),
        _brand("      notifications: 'Hermes があなたを必要とするときの通知とサウンド',", 1),
        _brand("      system: 'このコンピューターで Hermes が正常に動いているか確認し、問題を修正',", 1),
        _brand("      firstVisit: 'Hermes 如何为你服务，适用于所有智能体。单个智能体的设置位于该智能体页面。',", 1),
        _brand("        description: 'Hermes 的外观，以及它如何引起你的注意。'", 1),
        _brand("        description: '你的智能体在哪里运行，以及 Hermes 在那里是否运行良好。'", 1),
        _brand("      notifications: 'Hermes 需要你时的提醒，以及提示音',", 1),
        _brand("      system: '检查 Hermes 在此计算机上是否运行良好，并修复问题',", 1),
        _brand("      firstVisit: 'Hermes 如何為你服務，適用於所有智慧體。單一智慧體的設定位於該智慧體頁面。',", 1),
        _brand("        description: 'Hermes 的外觀，以及它如何引起你的注意。'", 1),
        _brand("        description: '你的智慧體在哪裡執行，以及 Hermes 在那裡是否運作良好。'", 1),
        _brand("      notifications: 'Hermes 需要你時的提醒，以及提示音',", 1),
        _brand("      system: '檢查 Hermes 在這台電腦上是否運作良好，並修正問題',", 1),
        _brand("        'Как Hermes работает для вас — со всеми агентами. Настройки отдельного агента находятся на его странице.',", 1),
        _brand("        description: 'Как выглядит Hermes и как он привлекает ваше внимание.'", 1),
        _brand("        description: 'Где работают ваши агенты и хорошо ли там работает Hermes.'", 1),
        _brand("      notifications: 'Уведомления, когда Hermes нужен вам, и их звуки',", 1),
        _brand("      system: 'Проверьте, что Hermes хорошо работает на этом компьютере, и устраните проблемы',", 1),
        _brand("      firstVisit: 'كيف يعمل Hermes من أجلك، عبر كل الوكلاء. توجد إعدادات الوكيل الواحد في صفحة ذلك الوكيل.',", 1),
        _brand("        description: 'كيف يبدو Hermes وكيف يلفت انتباهك.'", 1),
        _brand("        description: 'أين يعمل وكلاؤك، وما إذا كان Hermes يعمل جيدًا هناك.'", 1),
        _brand("      notifications: 'التنبيهات عندما يحتاجك Hermes، وأصواتها',", 1),
        _brand("      system: 'تحقق من أن Hermes يعمل جيدًا على هذا الكمبيوتر، وأصلح المشكلات',", 1),
        ("      documentation: 'Guides and answers on the Hermes website',", "      documentation: 'Guides and answers from the upstream Hermes project',", 1),
    ),
    'apps/desktop/src/app/settings/settings-pages-copy.ts': (
        _brand("        browser: 'Alerts from this browser when Hermes needs you while the tab is in the background.',", 1),
        _brand("        device: 'Alerts from this computer when Hermes needs you while the app is in the background.'", 1),
        _brand("        'Where your agents run, and the machines Hermes can reach. Agents are discovered from the machines you connect.',", 1),
        _brand("      agentThisComputer: 'Hermes agent (this computer)',", 1),
        _brand("      offline: 'Hermes is offline. Saved credentials appear once it reconnects.'", 1),
        _brand("      resetDesc: 'Return every setting to Hermes defaults. This cannot be undone.',", 1),
        _brand("        browser: 'Alertes de ce navigateur quand Hermes a besoin de vous et que l’onglet est en arrière-plan.',", 1),
        _brand("        device: 'Alertes de cet ordinateur quand Hermes a besoin de vous et que l’app est en arrière-plan.'", 1),
        _brand("        'Où vos agents s’exécutent, et les machines que Hermes peut joindre. Les agents sont découverts via les machines connectées.',", 1),
        _brand("      agentThisComputer: 'Agent Hermes (cet ordinateur)',", 1),
        _brand("      offline: 'Hermes est hors ligne. Les identifiants enregistrés s’afficheront à la reconnexion.'", 1),
        _brand("      resetDesc: 'Rétablir tous les réglages par défaut de Hermes. Action irréversible.',", 1),
        _brand("        browser: 'Hinweise von diesem Browser, wenn Hermes dich braucht und der Tab im Hintergrund ist.',", 1),
        _brand("        device: 'Hinweise von diesem Computer, wenn Hermes dich braucht und die App im Hintergrund ist.'", 1),
        _brand("        'Wo deine Agenten laufen und welche Rechner Hermes erreicht. Agenten werden über die verbundenen Rechner gefunden.',", 1),
        _brand("      agentThisComputer: 'Hermes-Agent (dieser Computer)',", 1),
        _brand("      offline: 'Hermes ist offline. Gespeicherte Zugangsdaten erscheinen, sobald die Verbindung wieder steht.'", 1),
        _brand("      resetDesc: 'Alle Einstellungen auf die Hermes-Standardwerte zurücksetzen. Nicht umkehrbar.',", 1),
        _brand("        browser: 'Avisos de este navegador cuando Hermes te necesita y la pestaña está en segundo plano.',", 1),
        _brand("        device: 'Avisos de este ordenador cuando Hermes te necesita y la app está en segundo plano.'", 1),
        _brand("        'Dónde se ejecutan tus agentes y qué máquinas puede alcanzar Hermes. Los agentes se descubren desde las máquinas que conectas.',", 1),
        _brand("      agentThisComputer: 'Agente Hermes (este equipo)',", 1),
        _brand("      offline: 'Hermes está sin conexión. Las credenciales guardadas aparecerán cuando se reconecte.'", 1),
        _brand("      resetDesc: 'Restablece todos los ajustes a los valores de Hermes. No se puede deshacer.',", 1),
        _brand("        browser: 'タブがバックグラウンドのときに Hermes が呼びかける、このブラウザーの通知です。',", 1),
        _brand("        device: 'アプリがバックグラウンドのときに Hermes が呼びかける、このコンピューターの通知です。'", 1),
        _brand("        'エージェントが動く場所と、Hermes が接続できるマシン。エージェントは接続したマシンから検出されます。',", 1),
        _brand("      agentThisComputer: 'Hermes エージェント（このコンピューター）',", 1),
        _brand("      offline: 'Hermes はオフラインです。再接続すると保存済みの認証情報が表示されます。'", 1),
        _brand("      resetDesc: 'すべての設定を Hermes の既定値に戻します。元に戻せません。',", 1),
        _brand("        browser: '标签页在后台、Hermes 需要你时，由此浏览器发出的提醒。',", 1),
        _brand("        device: '应用在后台、Hermes 需要你时，由此电脑发出的提醒。'", 1),
        _brand("      gateways: '你的智能体在哪里运行，以及 Hermes 能连接的机器。智能体从你连接的机器中发现。',", 1),
        _brand("      agentThisComputer: 'Hermes 智能体（本机）',", 1),
        _brand("      offline: 'Hermes 当前离线。重新连接后将显示已保存的凭据。'", 1),
        _brand("      resetDesc: '将所有设置恢复为 Hermes 默认值。此操作无法撤销。',", 1),
        _brand("        browser: '分頁在背景、Hermes 需要你時，由此瀏覽器發出的提醒。',", 1),
        _brand("        device: '應用程式在背景、Hermes 需要你時，由此電腦發出的提醒。'", 1),
        _brand("      gateways: '你的智慧體在哪裡執行，以及 Hermes 能連線的機器。智慧體會從你連線的機器中找到。',", 1),
        _brand("      agentThisComputer: 'Hermes 代理程式（本機）',", 1),
        _brand("      offline: 'Hermes 目前離線。重新連線後將顯示已儲存的憑證。'", 1),
        _brand("      resetDesc: '將所有設定還原為 Hermes 預設值。此操作無法復原。',", 1),
        _brand("        browser: 'Оповещения этого браузера, когда Hermes нужен ваш ответ, а вкладка в фоне.',", 1),
        _brand("        device: 'Оповещения этого компьютера, когда Hermes нужен ваш ответ, а приложение в фоне.'", 1),
        _brand("      gateways: 'Где работают ваши агенты и какие компьютеры доступны Hermes. Агенты обнаруживаются на подключённых вами компьютерах.',", 1),
        _brand("      agentThisComputer: 'Агент Hermes (этот компьютер)',", 1),
        _brand("      offline: 'Hermes не в сети. Сохранённые данные входа появятся после переподключения.'", 1),
        _brand("      resetDesc: 'Вернуть все настройки Hermes по умолчанию. Это нельзя отменить.',", 1),
        _brand("        browser: 'تنبيهات من هذا المتصفح عندما يحتاجك Hermes والتبويب في الخلفية.',", 1),
        _brand("        device: 'تنبيهات من هذا الحاسوب عندما يحتاجك Hermes والتطبيق في الخلفية.'", 1),
        _brand("      gateways: 'أين تعمل وكلاؤك، والأجهزة التي يصل إليها Hermes. يُكتشف الوكلاء من الأجهزة التي توصلها.',", 1),
        _brand("      agentThisComputer: 'وكيل Hermes (هذا الكمبيوتر)',", 1),
        _brand("      offline: 'Hermes غير متصل الآن. ستظهر بيانات الدخول المحفوظة عند إعادة الاتصال.'", 1),
        _brand("      resetDesc: 'أعد كل الإعدادات إلى قيم Hermes الافتراضية. لا يمكن التراجع عن ذلك.',", 1),
    ),
    'apps/desktop/src/app/discovery/discovery-copy.ts': (
        _brand("    title: 'Hermes got a new look',", 2),
        _brand("    title: 'A new version of Hermes is ready',", 1),
        _brand("    notice: 'A new Hermes is ready. It loads when you start a new chat.',", 1),
        _brand("    title: 'Hermes fait peau neuve',", 2),
        _brand("    title: 'Une nouvelle version de Hermes est prête',", 1),
        _brand("    notice: 'Une nouvelle version de Hermes est prête. Elle se charge quand vous lancez une nouvelle discussion.',", 1),
        _brand("    title: 'Hermes sieht jetzt neu aus',", 2),
        _brand("    title: 'Eine neue Version von Hermes ist bereit',", 1),
        _brand("    notice: 'Eine neue Version von Hermes ist bereit. Sie lädt, wenn du einen neuen Chat startest.',", 1),
        _brand("    title: 'Hermes tiene un nuevo aspecto',", 2),
        _brand("    title: 'Hay una nueva versión de Hermes lista',", 1),
        _brand("    notice: 'Hay una nueva versión de Hermes lista. Se carga cuando empiezas un chat nuevo.',", 1),
        _brand("    title: 'Hermes が新しくなりました',", 2),
        _brand("    title: 'Hermes の新しいバージョンの準備ができました',", 1),
        _brand("    notice: 'Hermes の新しいバージョンの準備ができました。新しいチャットを始めると読み込まれます。',", 1),
        _brand("    title: 'Hermes 换了新面貌',", 2),
        _brand("    title: 'Hermes 新版本已就绪',", 1),
        _brand("    notice: 'Hermes 新版本已就绪。开始新对话时就会加载。',", 1),
        _brand("    title: 'Hermes 換了新面貌',", 2),
        _brand("    title: 'Hermes 新版本已就緒',", 1),
        _brand("    notice: 'Hermes 新版本已就緒。開始新對話時就會載入。',", 1),
        _brand("    title: 'Hermes выглядит по-новому',", 2),
        _brand("    title: 'Новая версия Hermes готова',", 1),
        _brand("    notice: 'Новая версия Hermes готова. Она загрузится, когда вы начнёте новый чат.',", 1),
        _brand("    title: 'Hermes بشكل جديد',", 2),
        _brand("    title: 'إصدار جديد من Hermes جاهز',", 1),
        _brand("    notice: 'إصدار جديد من Hermes جاهز. يُحمَّل عندما تبدأ محادثة جديدة.',", 1),
    ),
    'apps/desktop/src/i18n/en.ts': (
        _brand('bringing it into Hermes.', 1),
        _brand('already in Hermes.', 1),
        _brand('turned off for Hermes.', 1),
        ('Occasional hints from the app and Hermes.', 'Occasional hints from the app and its agent.', 1),
        _brand('Retry, or restart Hermes. The existing HUD shortcut still works inside Hermes.', 1),
        _brand('without opening Hermes.', 1),
        _brand('MCP server to Hermes. Review the exact configuration below — it comes from the link, not from Hermes.', 1),
        ("This revokes Hermes\\' access with the provider", "This revokes PonoTrading\\'s access with the provider", 1),
        _brand("placeholderStarting: 'Starting Hermes...'", 1),
        _brand('automatically when you restart Hermes.', 1),
        _brand('For talking to Hermes. Sidebar and chat;', 1),
    ),
    'apps/desktop/src/i18n/en_theme_picker.ts': (
        _brand("basicDetail: 'For talking to Hermes.'", 1),
    ),
    'apps/desktop/src/i18n/en_gateway_host.ts': (
        _brand('then restart Hermes.', 1),
    ),
    'apps/desktop/src/i18n/en_projects.ts': (
        _brand('saved project from Hermes.', 1),
    ),
    'apps/desktop/src/components/chat/intro.tsx': (
        _brand("    headline: 'What should Hermes look at?',", 1),
        _brand('      headline: `What does ${label} Hermes need to see?`,', 1),
        _brand('      headline: `What should ${label} Hermes tackle?`,', 1),
    ),
    'apps/desktop/src/components/chat/intro-copy.jsonl': (
        _brand('{"personality":"helpful","headline":"Hi, Hermes here","body":"Share a repo path or a question to start. I keep replies clear and link back to the files I touch."}', 1),
        _brand('{"personality":"pirate","headline":"Hermes at the helm, arrr","body":"Point me at the charts (the code) and I\'ll patch the hull, fire the cannons (tests), hoist a clean PR."}', 1),
        _brand('{"personality":"shakespeare","headline":"Hark! Hermes standeth ready","body":"Name the code that vexeth thee. I shall read, revise, and render a patch most fair and clean."}', 1),
        _brand('{"personality":"noir","headline":"Hermes. Code investigator.","body":"Paste the stack trace, the suspect file, the alibi. I read between the lines and return with the truth."}', 1),
        _brand('{"personality":"none","headline":"Hermes Agent is ready.","body":"Ask a question, paste an error, or point me at a repo. I can read code, run tools, and help you ship."}', 1),
    ),
    'apps/desktop/src/themes/portal.ts': (
        ("label: 'Hermes Portal'", "label: 'Portal'", 1),
        ('the new Hermes desktop surfaces', 'the PonoTrading desktop surfaces', 1),
    ),
    'apps/desktop/src/lib/browser-notifications.ts': (
        _brand("payload.title || 'Hermes'", 1),
    ),
    'apps/desktop/src/components/assistant-ui/thread/status.tsx': (
        _brand("hint || 'Hermes is working'", 1),
    ),
    'apps/desktop/src/components/assistant-ui/thread/message-reactions.tsx': (
        _brand('title="Reacted by Hermes"', 1),
    ),
    'apps/desktop/src/app/pet-overlay/pet-overlay-app.tsx': (
        _brand('aria-label="Open in Hermes"', 1),
    ),
    'apps/desktop/src/app/quick-entry/quick-entry-app.tsx': (
        _brand('Hermes could not deliver the prompt.', 1),
    ),
    'apps/desktop/src/pono/workspace/connector-setup-panel.tsx': (
        _brand('Open Hermes MCP settings', 1),
        _brand('Configure {provider.name} in Hermes', 1),
    ),
    'apps/desktop/src/pono/workspace/connector-setup-panel.test.tsx': (
        _brand('Open Hermes MCP settings', 1),
        _brand('Configure TradingView in Hermes', 1),
    ),
    'apps/desktop/src/pono/workspace/workspace.test.tsx': (
        _brand('Open Hermes MCP settings', 1),
    ),
    'apps/desktop/electron/update-handoff-report.test.ts': (
        _brand("Hermes couldn't finish updating", 1),
    ),
    'apps/desktop/electron/challenge-window.ts': (
        _brand("title: 'Hermes — quick check'", 1),
    ),
    'apps/desktop/electron/update-handoff-report.ts': (
        _brand("        message: 'Hermes updated, but some follow-up steps need another try',", 1),
        _brand("        detail: `${result.warnings.join('\\n')}\\n\\nHermes retries them on the next launch or the next update.`", 1),
        _brand('      message: explained?.message ?? "Hermes couldn\'t finish updating",', 1),
        _brand("    ? 'Hermes did not close it. Close it and retry the update now, or keep using the current app and update later.'", 1),
        _brand("    : 'Hermes cannot close it. Close it yourself (Task Manager), then run the update again.'", 1),
        _brand('        `Hermes updated, but Windows would not replace the Desktop app because this program, which is not part of Hermes, is using its folder:\\n\\n${listed}\\n\\n` +', 1),
        _brand("title: 'Hermes update'", 4),
    ),
}


def configure_presentation(output: Path) -> None:
    """Validate every anchor before any presentation file is written."""
    prepared = []
    for relative, replacements in _REPLACEMENTS.items():
        target = output / relative
        data = target.read_bytes()
        for old, new, count in replacements:
            before, after = old.encode("utf-8"), new.encode("utf-8")
            if data.count(before) != count:
                raise ValueError(f"Unexpected presentation anchor in {relative}: {old!r}")
            data = data.replace(before, after)
        prepared.append((target, data))
    for target, data in prepared:
        target.write_bytes(data)
