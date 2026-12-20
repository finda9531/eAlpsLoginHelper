(() => {
    'use strict';

    const STORAGE_KEY = 'matrixChars';
    const INPUT_IDS = ['char1', 'char2', 'char3', 'char4'];
    const ASCII_ALPHA_PATTERN = /^[A-Z]$/;

    /**
     * 入力文字列から1文字の半角英大文字（A-Z）へ正規化する。
     * 全角英字（Ａ-Ｚ / ａ-ｚ）も半角に変換して受け付ける。
     * 有効な英字1文字でない場合は null を返す。
     * @param {string} raw
     * @returns {string | null}
     */
    function normalizeChar(raw) {
        if (typeof raw !== 'string') {
            return null;
        }
        const trimmed = raw.trim();
        if (trimmed.length === 0) {
            return null;
        }
        const halfWidth = trimmed.replace(/[Ａ-Ｚａ-ｚ]/g, (ch) =>
            String.fromCharCode(ch.charCodeAt(0) - 0xfee0)
        );
        const upper = halfWidth.toUpperCase();
        return ASCII_ALPHA_PATTERN.test(upper) ? upper : null;
    }

    /**
     * ペースト文字列等から有効な半角英大文字の配列を抽出する。
     * @param {string} raw
     * @returns {string[]}
     */
    function extractAlphaChars(raw) {
        if (typeof raw !== 'string') {
            return [];
        }
        const result = [];
        for (const ch of raw) {
            const normalized = normalizeChar(ch);
            if (normalized) {
                result.push(normalized);
            }
        }
        return result;
    }

    /**
     * 4要素の有効な認証文字配列かどうかを検証する。
     * @param {unknown} value
     * @returns {value is string[]}
     */
    function isValidSequence(value) {
        return (
            Array.isArray(value) &&
            value.length === INPUT_IDS.length &&
            value.every((ch) => typeof ch === 'string' && ASCII_ALPHA_PATTERN.test(ch))
        );
    }

    document.addEventListener('DOMContentLoaded', () => {
        const inputs = INPUT_IDS.map((id) => document.getElementById(id));
        const slots = inputs.map((input) => input?.closest('.char-slot') ?? null);
        const statusEl = document.getElementById('status');
        const statusTextEl = document.getElementById('statusText');

        if (inputs.some((el) => !el) || !statusEl || !statusTextEl) {
            return;
        }

        // 直近でストレージへ正常保存済みの4文字連結キー（重複書き込み抑止用）
        let lastSavedKey = '';
        // ステータスメッセージ復元タイマーID
        let statusTimerId = null;
        // IME変換中フラグ
        let isComposing = false;
        // 保存リクエスト世代番号（非同期レスポンスの順序逆転対策）
        let saveSequence = 0;

        /**
         * ステータス表示を更新する。
         * @param {'idle' | 'editing' | 'saved' | 'ready' | 'error'} state
         * @param {string} message
         */
        function setStatus(state, message) {
            statusEl.dataset.state = state;
            statusTextEl.textContent = message;
        }

        /**
         * 保留中のステータスタイマーを解除する。
         */
        function clearStatusTimer() {
            if (statusTimerId !== null) {
                clearTimeout(statusTimerId);
                statusTimerId = null;
            }
        }

        /**
         * 現在の入力状態に応じて各スロットの .is-filled クラスを同期する。
         */
        function syncSlotStyles() {
            inputs.forEach((input, index) => {
                const slot = slots[index];
                if (!slot) {
                    return;
                }
                const normalized = normalizeChar(input.value);
                slot.classList.toggle('is-filled', normalized !== null);
            });
        }

        /**
         * スロットに無効入力の視覚フィードバックを付与する。
         * @param {number} index
         */
        function triggerInvalidFeedback(index) {
            const slot = slots[index];
            if (slot) {
                slot.classList.remove('is-invalid');
                // 再アニメーション発火のためリフローを挟む
                void slot.offsetWidth;
                slot.classList.add('is-invalid');
                setTimeout(() => {
                    slot.classList.remove('is-invalid');
                }, 360);
            }
            clearStatusTimer();
            setStatus('error', '半角英字（A–Z）のみ入力できます');
            statusTimerId = setTimeout(() => {
                statusTimerId = null;
                updateProgressStatus();
            }, 1600);
        }

        /**
         * 全スロットに保存完了アニメーションを付与する。
         */
        function triggerSavedAnimation() {
            slots.forEach((slot) => {
                if (!slot) {
                    return;
                }
                slot.classList.remove('is-saved');
                void slot.offsetWidth;
                slot.classList.add('is-saved');
                setTimeout(() => {
                    slot.classList.remove('is-saved');
                }, 520);
            });
        }

        /**
         * 現在の4枠の正規化済み値配列を返す（未入力・不正は null）。
         * @returns {(string | null)[]}
         */
        function getCurrentNormalizedChars() {
            return inputs.map((input) => normalizeChar(input.value));
        }

        /**
         * 現在の入力進捗に合わせたステータス文言を表示する。
         */
        function updateProgressStatus() {
            const chars = getCurrentNormalizedChars();
            const filledCount = chars.filter((c) => c !== null).length;

            if (filledCount === 0) {
                setStatus('idle', '4文字（A–Z）を入力すると自動保存されます');
                return;
            }

            if (filledCount < INPUT_IDS.length) {
                const remaining = INPUT_IDS.length - filledCount;
                setStatus('editing', `あと ${remaining} 文字入力すると保存されます`);
                return;
            }

            const currentKey = chars.join('');
            if (currentKey === lastSavedKey) {
                setStatus('ready', '設定済み・自動保存オン');
            } else {
                setStatus('editing', '保存中...');
            }
        }

        /**
         * 4文字すべてが有効な英字で揃っている場合のみ自動保存する。
         * 入力途中（1〜3文字）や全空欄では既存設定を上書きしない。
         */
        function tryAutoSave() {
            syncSlotStyles();
            clearStatusTimer();

            const chars = getCurrentNormalizedChars();
            const filledCount = chars.filter((c) => c !== null).length;

            if (filledCount < INPUT_IDS.length) {
                updateProgressStatus();
                return;
            }

            const currentKey = chars.join('');
            if (currentKey === lastSavedKey) {
                setStatus('ready', '設定済み・自動保存オン');
                return;
            }

            const currentSeq = ++saveSequence;
            setStatus('editing', '保存中...');

            chrome.storage.sync.set({ [STORAGE_KEY]: chars }, () => {
                // より新しい保存要求が発行済みなら古いコールバックを無視する
                if (currentSeq !== saveSequence) {
                    return;
                }

                if (chrome.runtime.lastError) {
                    setStatus('error', '保存に失敗しました。再度お試しください');
                    return;
                }

                lastSavedKey = currentKey;
                triggerSavedAnimation();
                setStatus('saved', '保存しました');
                statusTimerId = setTimeout(() => {
                    statusTimerId = null;
                    if (getCurrentNormalizedChars().join('') === lastSavedKey) {
                        setStatus('ready', '設定済み・自動保存オン');
                    }
                }, 1800);
            });
        }

        /**
         * 単一スロットへの入力値を処理し、有効なら次スロットへフォーカス移動する。
         * @param {number} index
         */
        function handleSingleInput(index) {
            const input = inputs[index];
            const raw = input.value;

            if (raw === '') {
                tryAutoSave();
                return;
            }

            // 複数文字が入った場合（IME確定やオートフィル等）は末尾または先頭から順に扱う
            const extracted = extractAlphaChars(raw);
            if (extracted.length === 0) {
                input.value = '';
                syncSlotStyles();
                triggerInvalidFeedback(index);
                return;
            }

            if (extracted.length > 1) {
                applyCharsFrom(index, extracted);
                return;
            }

            input.value = extracted[0];

            // 次の入力欄があれば自動でフォーカスを移す
            if (index < inputs.length - 1) {
                inputs[index + 1].focus();
            }

            tryAutoSave();
        }

        /**
         * 抽出された英字列を入力欄へ展開し、自動保存を試行する。
         * 4文字以上の場合は先頭スロットから、それ未満の場合は指定位置から配置する。
         * @param {number} startIndex
         * @param {string[]} chars
         */
        function applyCharsFrom(startIndex, chars) {
            const origin = chars.length >= inputs.length ? 0 : startIndex;
            let lastFilledIndex = origin;

            for (let i = 0; i < chars.length && origin + i < inputs.length; i++) {
                inputs[origin + i].value = chars[i];
                lastFilledIndex = origin + i;
            }

            const nextIndex = Math.min(lastFilledIndex + 1, inputs.length - 1);
            inputs[nextIndex].focus();
            tryAutoSave();
        }

        // 各入力欄のイベント登録
        inputs.forEach((input, index) => {
            input.addEventListener('focus', () => {
                // 既存文字がある枠でも1打鍵で上書きできるよう全選択する
                input.select();
            });

            input.addEventListener('compositionstart', () => {
                isComposing = true;
            });

            input.addEventListener('compositionend', () => {
                isComposing = false;
                handleSingleInput(index);
            });

            input.addEventListener('input', () => {
                if (isComposing) {
                    return;
                }
                handleSingleInput(index);
            });

            input.addEventListener('keydown', (event) => {
                if (event.key === 'Backspace' && input.value === '' && index > 0) {
                    event.preventDefault();
                    const prev = inputs[index - 1];
                    prev.value = '';
                    prev.focus();
                    tryAutoSave();
                    return;
                }

                if (event.key === 'ArrowLeft' && index > 0) {
                    event.preventDefault();
                    inputs[index - 1].focus();
                    return;
                }

                if (event.key === 'ArrowRight' && index < inputs.length - 1) {
                    event.preventDefault();
                    inputs[index + 1].focus();
                }
            });

            input.addEventListener('paste', (event) => {
                event.preventDefault();
                const pastedText = event.clipboardData ? event.clipboardData.getData('text') : '';
                const extracted = extractAlphaChars(pastedText);
                if (extracted.length === 0) {
                    triggerInvalidFeedback(index);
                    return;
                }
                applyCharsFrom(index, extracted);
            });
        });

        // 保存済みの設定を読み込む
        chrome.storage.sync.get([STORAGE_KEY], (result) => {
            if (chrome.runtime.lastError) {
                setStatus('error', '設定の読み込みに失敗しました');
                return;
            }

            const savedChars = result ? result[STORAGE_KEY] : null;
            if (isValidSequence(savedChars)) {
                savedChars.forEach((ch, index) => {
                    inputs[index].value = ch;
                });
                lastSavedKey = savedChars.join('');
                syncSlotStyles();
                setStatus('ready', '設定済み・自動保存オン');
                return;
            }

            // 未設定または不完全な配列だった場合は有効な文字のみ反映し、最初の空欄へフォーカスする
            if (Array.isArray(savedChars)) {
                savedChars.slice(0, INPUT_IDS.length).forEach((raw, index) => {
                    const normalized = normalizeChar(raw);
                    inputs[index].value = normalized || '';
                });
            }

            syncSlotStyles();
            const firstEmptyIndex = inputs.findIndex((input) => input.value === '');
            if (firstEmptyIndex >= 0) {
                inputs[firstEmptyIndex].focus();
            }
            updateProgressStatus();
        });
    });
})();
