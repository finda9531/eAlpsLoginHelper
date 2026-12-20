(() => {
    'use strict';

    const STORAGE_KEY = 'matrixChars';
    const INPUT_IDS = ['char1', 'char2', 'char3', 'char4'];
    const ALL_INDICES = [0, 1, 2, 3];
    const ASCII_ALPHA_PATTERN = /^[A-Z]$/;

    const SAVED_FLASH_MS = 900;
    const SAVED_TOAST_MS = 1300;
    const CLEARED_TOAST_MS = 1200;
    const ERROR_TOAST_MS = 1600;
    const INVALID_FLASH_MS = 360;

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
        const headerEl = document.getElementById('morphHeader');
        const savedBadgeTextEl = document.getElementById('savedBadgeText');

        if (inputs.some((el) => !el)) {
            return;
        }

        // ストレージ確定済みの4文字連結キー（未設定時は空文字）
        let lastSavedKey = '';
        // 現在最新で意図・送信済みの4文字連結キー（高速往復変更時の取りこぼし防止）
        let pendingKey = '';
        // ユーザーが初期読み込み完了前に編集を開始したかどうか
        let hasUserEdited = false;
        // 各スロットの直前の有効値（不正入力時の復元および1打鍵上書き判定用）
        const prevValues = ['', '', '', ''];
        // IME変換中フラグ
        let isComposing = false;
        // 保存リクエスト世代番号（非同期レスポンスの順序逆転対策）
        let saveSequence = 0;
        // 緑枠ハイライト解除タイマーID
        let savedTimerId = null;
        // モーフィングヘッダー復元タイマーID
        let headerTimerId = null;
        // スロット別赤枠解除タイマーID（連続無効入力時の早期解除防止）
        const invalidTimerIds = [null, null, null, null];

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
         * ヘッダー中央を「eALPS」から通知ピルへ一時的にモーフィングさせる。
         * @param {string} message
         * @param {'saved' | 'error'} type
         * @param {number} durationMs
         */
        function showHeaderToast(message, type, durationMs) {
            if (!headerEl || !savedBadgeTextEl) {
                return;
            }
            if (headerTimerId !== null) {
                clearTimeout(headerTimerId);
                headerTimerId = null;
            }

            savedBadgeTextEl.textContent = message;
            headerEl.classList.remove('is-saved', 'is-error');
            headerEl.classList.add(type === 'error' ? 'is-error' : 'is-saved');

            headerTimerId = setTimeout(() => {
                headerTimerId = null;
                headerEl.classList.remove('is-saved', 'is-error');
            }, durationMs);
        }

        /**
         * 指定スロットに赤枠＋シェイクのフィードバックを付与する。
         * スロット別タイマーで連続発火時の早期解除を防止する。
         * @param {number[]} indices
         */
        function triggerInvalidFeedback(indices) {
            indices.forEach((index) => {
                const slot = slots[index];
                if (!slot) {
                    return;
                }
                if (invalidTimerIds[index] !== null) {
                    clearTimeout(invalidTimerIds[index]);
                    invalidTimerIds[index] = null;
                }
                slot.classList.remove('is-saved', 'is-invalid');
                // 再アニメーション発火のためリフローを挟む
                void slot.offsetWidth;
                slot.classList.add('is-invalid');
                invalidTimerIds[index] = setTimeout(() => {
                    invalidTimerIds[index] = null;
                    slot.classList.remove('is-invalid');
                }, INVALID_FLASH_MS);
            });
        }

        /**
         * 全スロットの緑枠ハイライトと中央ヘッダーの「保存しました」表示を連動させる。
         */
        function triggerSavedFeedback() {
            if (savedTimerId !== null) {
                clearTimeout(savedTimerId);
                savedTimerId = null;
            }

            slots.forEach((slot) => {
                if (!slot) {
                    return;
                }
                slot.classList.remove('is-invalid', 'is-saved');
                // 連続変更時も再点灯するようリフローを挟む
                void slot.offsetWidth;
                slot.classList.add('is-saved');
            });

            savedTimerId = setTimeout(() => {
                savedTimerId = null;
                slots.forEach((slot) => {
                    if (slot) {
                        slot.classList.remove('is-saved');
                    }
                });
            }, SAVED_FLASH_MS);

            showHeaderToast('保存しました', 'saved', SAVED_TOAST_MS);
        }

        /**
         * 現在の4枠の正規化済み値配列を返す（未入力・不正は null）。
         * @returns {(string | null)[]}
         */
        function getCurrentNormalizedChars() {
            return inputs.map((input) => normalizeChar(input.value));
        }

        /**
         * 現在の入力状態に応じて自動保存または全枠クリアを実行する。
         * - 全4枠が有効な英字: 変更があれば chrome.storage.sync.set で保存
         * - 全4枠が空: 既存設定があれば chrome.storage.sync.remove でクリーン解除
         * - 1〜3枠のみ入力（編集途中）: 既存設定を保護し書き込みを行わない
         */
        function tryAutoSave() {
            syncSlotStyles();

            const chars = getCurrentNormalizedChars();
            const filledCount = chars.filter((c) => c !== null).length;

            // 全4枠が空の場合のみ設定を解除する
            if (filledCount === 0) {
                if (pendingKey === '') {
                    return;
                }

                const currentSeq = ++saveSequence;
                pendingKey = '';

                chrome.storage.sync.remove(STORAGE_KEY, () => {
                    if (currentSeq !== saveSequence) {
                        return;
                    }

                    if (chrome.runtime.lastError) {
                        pendingKey = lastSavedKey;
                        triggerInvalidFeedback(ALL_INDICES);
                        showHeaderToast('エラー', 'error', ERROR_TOAST_MS);
                        return;
                    }

                    lastSavedKey = '';
                    showHeaderToast('解除しました', 'saved', CLEARED_TOAST_MS);
                });
                return;
            }

            // 入力途中（1〜3文字）は既存設定を不完全データで上書きしない
            if (filledCount < INPUT_IDS.length) {
                return;
            }

            const currentKey = chars.join('');
            if (currentKey === pendingKey) {
                return;
            }

            const currentSeq = ++saveSequence;
            pendingKey = currentKey;

            chrome.storage.sync.set({ [STORAGE_KEY]: chars }, () => {
                // より新しい保存要求が発行済みなら古いコールバックを無視する
                if (currentSeq !== saveSequence) {
                    return;
                }

                if (chrome.runtime.lastError) {
                    pendingKey = lastSavedKey;
                    triggerInvalidFeedback(ALL_INDICES);
                    showHeaderToast('エラー', 'error', ERROR_TOAST_MS);
                    return;
                }

                lastSavedKey = currentKey;
                triggerSavedFeedback();
            });
        }

        /**
         * 単一スロットへの入力値を処理し、有効なら次スロットへフォーカス移動する。
         * - 無効文字入力時は既存値を消さずに復元して赤枠反応
         * - 選択外れ等で既存文字＋新文字の2文字になった場合は新文字で1打鍵上書き
         * @param {number} index
         */
        function handleSingleInput(index) {
            hasUserEdited = true;
            const input = inputs[index];
            const raw = input.value;
            const prev = prevValues[index];

            if (raw === '') {
                prevValues[index] = '';
                tryAutoSave();
                return;
            }

            const extracted = extractAlphaChars(raw);

            // 有効な英字が0件（例: 数字や記号のみ入力）-> 既存値を復元して赤枠反応
            if (extracted.length === 0) {
                input.value = prev;
                syncSlotStyles();
                triggerInvalidFeedback([index]);
                return;
            }

            // 既存文字の後ろに無効文字が打たれたケース（例: 'B5'）-> 既存値を維持して赤枠反応
            if (extracted.length === 1 && raw.trim().length > 1 && prev !== '' && extracted[0] === prev) {
                input.value = prev;
                syncSlotStyles();
                triggerInvalidFeedback([index]);
                return;
            }

            // 既存文字＋新文字の2文字（例: 'BZ' または 'ZB'）-> 新しい1文字で上書き
            let chosenSingle = null;
            if (extracted.length === 2 && prev !== '') {
                if (extracted[0] === prev && extracted[1] !== prev) {
                    chosenSingle = extracted[1];
                } else if (extracted[1] === prev && extracted[0] !== prev) {
                    chosenSingle = extracted[0];
                }
            }

            if (extracted.length > 1 && chosenSingle === null) {
                applyCharsFrom(index, extracted);
                return;
            }

            const nextChar = chosenSingle !== null ? chosenSingle : extracted[0];
            input.value = nextChar;
            prevValues[index] = nextChar;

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
            hasUserEdited = true;
            const origin = chars.length >= inputs.length ? 0 : startIndex;
            let lastFilledIndex = origin;

            for (let i = 0; i < chars.length && origin + i < inputs.length; i++) {
                const targetIndex = origin + i;
                inputs[targetIndex].value = chars[i];
                prevValues[targetIndex] = chars[i];
                lastFilledIndex = targetIndex;
            }

            const nextIndex = Math.min(lastFilledIndex + 1, inputs.length - 1);
            inputs[nextIndex].focus();
            tryAutoSave();
        }

        /**
         * ポップアップが閉じられる直前などに未送信の完全4文字があれば確実に保存する。
         */
        function flushPendingSave() {
            if (isComposing) {
                return;
            }
            const chars = getCurrentNormalizedChars();
            if (chars.every((c) => c !== null) && chars.join('') !== pendingKey) {
                tryAutoSave();
            }
        }

        // 各入力欄のイベント登録
        inputs.forEach((input, index) => {
            input.addEventListener('focus', () => {
                // 既存文字がある枠でも1打鍵で上書きできるよう全選択する
                input.select();
            });

            input.addEventListener('mouseup', (event) => {
                // クリック直後の選択解除を防ぎ、常に全選択状態を維持する
                event.preventDefault();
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
                if (event.key === 'Enter') {
                    event.preventDefault();
                    const chars = getCurrentNormalizedChars();
                    if (chars.every((c) => c !== null)) {
                        const currentKey = chars.join('');
                        if (currentKey === lastSavedKey && currentKey !== '') {
                            // すでに保存済みなら無駄な再書き込みをせず完了表示のみ返す
                            triggerSavedFeedback();
                        } else {
                            tryAutoSave();
                        }
                    } else {
                        const emptyIndices = chars
                            .map((c, i) => (c === null ? i : -1))
                            .filter((i) => i >= 0);
                        triggerInvalidFeedback(emptyIndices);
                    }
                    return;
                }

                if (event.key === 'Backspace' && input.value === '' && index > 0) {
                    event.preventDefault();
                    hasUserEdited = true;
                    const prev = inputs[index - 1];
                    prev.value = '';
                    prevValues[index - 1] = '';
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
                    triggerInvalidFeedback([index]);
                    return;
                }
                applyCharsFrom(index, extracted);
            });
        });

        // ポップアップ即閉じ・非表示化時の保険フラッシュ
        window.addEventListener('pagehide', flushPendingSave);
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                flushPendingSave();
            }
        });

        // 保存済みの設定を読み込む
        chrome.storage.sync.get([STORAGE_KEY], (result) => {
            if (chrome.runtime.lastError) {
                triggerInvalidFeedback(ALL_INDICES);
                showHeaderToast('エラー', 'error', ERROR_TOAST_MS);
                return;
            }

            const savedChars = result ? result[STORAGE_KEY] : null;
            const baselineKey = isValidSequence(savedChars) ? savedChars.join('') : '';

            // 読み込み完了前にユーザーが先行入力していた場合は入力値を上書きしない
            if (hasUserEdited) {
                lastSavedKey = baselineKey;
                pendingKey = baselineKey;
                tryAutoSave();
                return;
            }

            if (isValidSequence(savedChars)) {
                savedChars.forEach((ch, index) => {
                    inputs[index].value = ch;
                    prevValues[index] = ch;
                });
                lastSavedKey = baselineKey;
                pendingKey = baselineKey;
                syncSlotStyles();
                return;
            }

            // 未設定または不完全な配列だった場合は有効な文字のみ反映し、最初の空欄へフォーカスする
            if (Array.isArray(savedChars)) {
                savedChars.slice(0, INPUT_IDS.length).forEach((raw, index) => {
                    const normalized = normalizeChar(raw);
                    inputs[index].value = normalized || '';
                    prevValues[index] = normalized || '';
                });
            }

            syncSlotStyles();
            const firstEmptyIndex = inputs.findIndex((input) => input.value === '');
            if (firstEmptyIndex >= 0) {
                inputs[firstEmptyIndex].focus();
            }
        });
    });
})();
