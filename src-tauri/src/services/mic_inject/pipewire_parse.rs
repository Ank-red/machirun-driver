//! `PipeWire`（`pw-dump` / `pw-link`）出力の純粋パーサー
use serde_json::Value;
use std::collections::HashMap;

/// `PipeWire` ポートの解析結果
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PwPortInfo {
    pub id: u64,
    pub channel: String,
}

/// `PipeWire` の音声入力ストリームノード解析結果
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PwInputNode {
    pub id: u64,
    pub node_name: String,
    pub display_name: String,
    pub priority: u8,
    pub ports: Vec<PwPortInfo>,
}

impl PwInputNode {
    /// `VRChat` または Wine / Proton 系の推奨ターゲットかどうかを返す
    pub fn is_recommended(&self) -> bool {
        self.priority > 0
    }

    /// 永続化用の安定ターゲット ID を返す（`node_name` → `display_name` → 数値 ID の順でフォールバック）
    pub fn stable_target_id(&self) -> String {
        if !self.node_name.trim().is_empty() {
            self.node_name.clone()
        } else if !self.display_name.trim().is_empty() {
            self.display_name.clone()
        } else {
            self.id.to_string()
        }
    }
}

/// ターゲット指定 (`""` は `VRChat` 自動検出、それ以外はノード名・表示名優先、旧数値 ID フォールバック) に合致するノードを選択する
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub fn select_target_node<'a>(
    nodes: &'a [PwInputNode],
    target_id: &str,
) -> Option<&'a PwInputNode> {
    let trimmed = target_id.trim();
    if trimmed.is_empty() {
        // 自動検出: VRChat / Wine 系推奨ノードのうち、入力ポートを持つ最優先ノード
        return nodes
            .iter()
            .find(|n| n.is_recommended() && !n.ports.is_empty());
    }

    // 1. 安定したノード名一致を最優先
    if let Some(hit) = nodes
        .iter()
        .find(|n| !n.ports.is_empty() && n.node_name == trimmed)
    {
        return Some(hit);
    }

    // 2. 表示名一致
    if let Some(hit) = nodes
        .iter()
        .find(|n| !n.ports.is_empty() && n.display_name == trimmed)
    {
        return Some(hit);
    }

    // 3. 旧設定（数値ノード ID）との互換フォールバック
    if let Ok(parsed_id) = trimmed.parse::<u64>() {
        return nodes
            .iter()
            .find(|n| n.id == parsed_id && !n.ports.is_empty());
    }

    None
}

/// 文字列が `VRChat` / Proton / Wine 系マイク入力ノードかを判定し優先度を返す
/// - 2: `VRChat` 直接一致
/// - 1: Wine / Proton 経由の候補
/// - 0: その他の一般アプリ
pub fn classify_vrchat_priority(
    node_name: &str,
    app_name: &str,
    process_binary: &str,
    media_name: &str,
) -> u8 {
    let combined = format!(
        "{} {} {} {}",
        node_name.to_ascii_lowercase(),
        app_name.to_ascii_lowercase(),
        process_binary.to_ascii_lowercase(),
        media_name.to_ascii_lowercase()
    );

    if combined.contains("vrchat") {
        2
    } else {
        u8::from(
            combined.contains("wine64-preloader")
                || combined.contains("wine-preloader")
                || combined.contains("proton")
                || combined.contains("wine"),
        )
    }
}

/// JSON オブジェクトから文字列プロパティを抽出する
fn prop_str(props: &Value, key: &str) -> String {
    props
        .get(key)
        .and_then(|v| {
            v.as_str()
                .map(ToString::to_string)
                .or_else(|| v.as_u64().map(|n| n.to_string()))
                .or_else(|| v.as_i64().map(|n| n.to_string()))
        })
        .unwrap_or_default()
}

/// JSON 値からノード ID を u64 として取得する（数値・文字列どちらにも対応）
fn parse_u64_field(val: Option<&Value>) -> Option<u64> {
    let v = val?;
    v.as_u64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))
}

/// ポート一覧をチャンネル順 (FL -> FR -> その他) に整列する
fn sort_ports_by_channel(ports: &mut [PwPortInfo]) {
    ports.sort_by(|a, b| {
        let rank = |ch: &str| match ch.to_ascii_uppercase().as_str() {
            "FL" | "MONO" => 0,
            "FR" => 1,
            _ => 2,
        };
        rank(&a.channel)
            .cmp(&rank(&b.channel))
            .then_with(|| a.id.cmp(&b.id))
    });
}

/// `pw-dump` の JSON 出力から、マイク入力を受け取っている `Stream/Input/Audio` ノード一覧を抽出する
pub fn parse_input_nodes(pw_dump_json: &str) -> Result<Vec<PwInputNode>, String> {
    let items: Vec<Value> = serde_json::from_str(pw_dump_json)
        .map_err(|e| format!("pw-dump のJSON解析に失敗しました: {e}"))?;

    let mut ports_by_node: HashMap<u64, Vec<PwPortInfo>> = HashMap::new();
    for obj in &items {
        if obj.get("type").and_then(Value::as_str) != Some("PipeWire:Interface:Port") {
            continue;
        }
        let Some(port_id) = parse_u64_field(obj.get("id")) else {
            continue;
        };
        let Some(info) = obj.get("info") else {
            continue;
        };
        let direction = info
            .get("direction")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if direction != "input" && direction != "in" {
            continue;
        }
        let props = info.get("props").unwrap_or(&Value::Null);
        let Some(node_id) =
            parse_u64_field(info.get("node-id")).or_else(|| parse_u64_field(props.get("node.id")))
        else {
            continue;
        };

        let channel = prop_str(props, "audio.channel");
        ports_by_node.entry(node_id).or_default().push(PwPortInfo {
            id: port_id,
            channel,
        });
    }

    let mut nodes = Vec::new();
    for obj in &items {
        if obj.get("type").and_then(Value::as_str) != Some("PipeWire:Interface:Node") {
            continue;
        }
        let Some(node_id) = parse_u64_field(obj.get("id")) else {
            continue;
        };
        let Some(info) = obj.get("info") else {
            continue;
        };
        let props = info.get("props").unwrap_or(&Value::Null);
        let media_class = prop_str(props, "media.class");
        if media_class != "Stream/Input/Audio" {
            continue;
        }

        let node_name = prop_str(props, "node.name");
        let application_name = prop_str(props, "application.name");
        let process_binary = prop_str(props, "application.process.binary");
        let media_name = prop_str(props, "media.name");

        let mut ports = ports_by_node.remove(&node_id).unwrap_or_default();
        sort_ports_by_channel(&mut ports);

        let priority =
            classify_vrchat_priority(&node_name, &application_name, &process_binary, &media_name);

        let display_name = if !application_name.is_empty()
            && !node_name.is_empty()
            && application_name != node_name
        {
            format!("{application_name} ({node_name})")
        } else if !application_name.is_empty() {
            application_name.clone()
        } else if !node_name.is_empty() {
            node_name.clone()
        } else {
            format!("Audio Input #{node_id}")
        };

        nodes.push(PwInputNode {
            id: node_id,
            node_name,
            display_name,
            priority,
            ports,
        });
    }

    nodes.sort_by(|a, b| {
        b.priority
            .cmp(&a.priority)
            .then_with(|| a.display_name.cmp(&b.display_name))
            .then_with(|| a.id.cmp(&b.id))
    });

    Ok(nodes)
}

/// `pw-dump` の JSON 出力から、自アプリ放送出力ノードの `out` ポート一覧を取得する
pub fn find_broadcast_output_ports(
    pw_dump_json: &str,
    target_node_name: &str,
    expected_pid: Option<u32>,
) -> Result<Vec<PwPortInfo>, String> {
    let items: Vec<Value> = serde_json::from_str(pw_dump_json)
        .map_err(|e| format!("pw-dump のJSON解析に失敗しました: {e}"))?;

    let mut matched_node_id: Option<u64> = None;
    let mut fallback_node_id: Option<u64> = None;

    for obj in &items {
        if obj.get("type").and_then(Value::as_str) != Some("PipeWire:Interface:Node") {
            continue;
        }
        let Some(node_id) = parse_u64_field(obj.get("id")) else {
            continue;
        };
        let Some(info) = obj.get("info") else {
            continue;
        };
        let props = info.get("props").unwrap_or(&Value::Null);
        if prop_str(props, "node.name") != target_node_name {
            continue;
        }

        if let Some(pid) = expected_pid {
            let prop_pid = parse_u64_field(props.get("application.process.id"));
            if prop_pid == Some(pid as u64) {
                matched_node_id = Some(node_id);
                break;
            }
        }
        fallback_node_id = Some(node_id);
    }

    let Some(node_id) = matched_node_id.or(fallback_node_id) else {
        return Ok(Vec::new());
    };

    let mut out_ports = Vec::new();
    for obj in &items {
        if obj.get("type").and_then(Value::as_str) != Some("PipeWire:Interface:Port") {
            continue;
        }
        let Some(port_id) = parse_u64_field(obj.get("id")) else {
            continue;
        };
        let Some(info) = obj.get("info") else {
            continue;
        };
        let direction = info
            .get("direction")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if direction != "output" && direction != "out" {
            continue;
        }
        let props = info.get("props").unwrap_or(&Value::Null);
        let parent_id =
            parse_u64_field(info.get("node-id")).or_else(|| parse_u64_field(props.get("node.id")));
        if parent_id != Some(node_id) {
            continue;
        }

        out_ports.push(PwPortInfo {
            id: port_id,
            channel: prop_str(props, "audio.channel"),
        });
    }

    sort_ports_by_channel(&mut out_ports);
    Ok(out_ports)
}

/// 出力ポート群と入力ポート群から `pw-link` で結線する `(out_port_id, in_port_id)` ペアと、
/// モノラル合流時のゲイン減衰フラグ（true なら -6dB 補正）を計算する
pub fn compute_link_pairs(
    out_ports: &[PwPortInfo],
    in_ports: &[PwPortInfo],
) -> (Vec<(u64, u64)>, bool) {
    if out_ports.is_empty() || in_ports.is_empty() {
        return (Vec::new(), false);
    }

    // 受け側がモノラル1ポートの場合、L/R両チャンネルを合流させ -6dB でクリップを防止する
    if in_ports.len() == 1 {
        let target_id = in_ports[0].id;
        let pairs: Vec<(u64, u64)> = out_ports
            .iter()
            .take(2)
            .map(|p| (p.id, target_id))
            .collect();
        let needs_mono_attenuation = pairs.len() > 1;
        return (pairs, needs_mono_attenuation);
    }

    let mut pairs = Vec::new();
    let mut used_in = vec![false; in_ports.len()];

    // 1. チャンネル名 (FL / FR 等) が一致するポート同士を優先接続
    for out_p in out_ports {
        if out_p.channel.is_empty() {
            continue;
        }
        if let Some((idx, in_p)) = in_ports
            .iter()
            .enumerate()
            .find(|(i, inp)| !used_in[*i] && inp.channel.eq_ignore_ascii_case(&out_p.channel))
        {
            used_in[idx] = true;
            pairs.push((out_p.id, in_p.id));
        }
    }

    // 2. チャンネル名が未設定または一致しなかった場合は先頭から順に対応付け
    if pairs.is_empty() {
        for (out_p, in_p) in out_ports.iter().zip(in_ports.iter()) {
            pairs.push((out_p.id, in_p.id));
        }
    }

    (pairs, false)
}

#[cfg(test)]
#[allow(clippy::unwrap_used, clippy::expect_used)]
mod tests {
    use super::*;

    const SAMPLE_PW_DUMP: &str = r#"[
        {
            "id": 40,
            "type": "PipeWire:Interface:Node",
            "info": {
                "props": {
                    "media.class": "Stream/Input/Audio",
                    "node.name": "Discord",
                    "application.name": "Discord",
                    "application.process.binary": "Discord"
                }
            }
        },
        {
            "id": 41,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "input",
                "node-id": 40,
                "props": { "port.name": "input_MONO", "audio.channel": "MONO" }
            }
        },
        {
            "id": 50,
            "type": "PipeWire:Interface:Node",
            "info": {
                "props": {
                    "media.class": "Stream/Input/Audio",
                    "node.name": "wine64-preloader",
                    "application.name": "Wine",
                    "application.process.binary": "wine64-preloader"
                }
            }
        },
        {
            "id": 51,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "in",
                "node-id": 50,
                "props": { "port.name": "input_FL", "audio.channel": "FL" }
            }
        },
        {
            "id": 60,
            "type": "PipeWire:Interface:Node",
            "info": {
                "props": {
                    "media.class": "Stream/Input/Audio",
                    "node.name": "VRChat.exe",
                    "application.name": "VRChat",
                    "application.process.binary": "VRChat.exe"
                }
            }
        },
        {
            "id": 62,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "in",
                "node-id": 60,
                "props": { "port.name": "input_FR", "audio.channel": "FR" }
            }
        },
        {
            "id": 61,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "in",
                "node-id": 60,
                "props": { "port.name": "input_FL", "audio.channel": "FL" }
            }
        },
        {
            "id": 80,
            "type": "PipeWire:Interface:Node",
            "info": {
                "props": {
                    "media.class": "Stream/Output/Audio",
                    "node.name": "machirun-driver-broadcast",
                    "application.process.id": "12345"
                }
            }
        },
        {
            "id": 82,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "out",
                "node-id": 80,
                "props": { "port.name": "output_FR", "audio.channel": "FR" }
            }
        },
        {
            "id": 81,
            "type": "PipeWire:Interface:Port",
            "info": {
                "direction": "out",
                "node-id": 80,
                "props": { "port.name": "output_FL", "audio.channel": "FL" }
            }
        }
    ]"#;

    #[test]
    fn parses_and_prioritizes_vrchat_and_wine_input_nodes() {
        let nodes = parse_input_nodes(SAMPLE_PW_DUMP).expect("valid pw-dump JSON");
        assert_eq!(nodes.len(), 3);

        // VRChat.exe が最優先、次が wine64-preloader、最後が Discord
        assert_eq!(nodes[0].id, 60);
        assert!(nodes[0].is_recommended());
        assert_eq!(nodes[0].priority, 2);
        assert_eq!(nodes[0].ports.len(), 2);
        assert_eq!(nodes[0].ports[0].channel, "FL");
        assert_eq!(nodes[0].ports[1].channel, "FR");

        assert_eq!(nodes[1].id, 50);
        assert!(nodes[1].is_recommended());
        assert_eq!(nodes[1].priority, 1);

        assert_eq!(nodes[2].id, 40);
        assert!(!nodes[2].is_recommended());
        assert_eq!(nodes[2].priority, 0);
    }

    #[test]
    fn finds_broadcast_output_ports_by_node_name_and_pid() {
        let ports =
            find_broadcast_output_ports(SAMPLE_PW_DUMP, "machirun-driver-broadcast", Some(12345))
                .expect("valid pw-dump JSON");
        assert_eq!(ports.len(), 2);
        assert_eq!(ports[0].id, 81);
        assert_eq!(ports[0].channel, "FL");
        assert_eq!(ports[1].id, 82);
        assert_eq!(ports[1].channel, "FR");
    }

    #[test]
    fn computes_stereo_and_mono_link_pairs() {
        let out_ports =
            find_broadcast_output_ports(SAMPLE_PW_DUMP, "machirun-driver-broadcast", Some(12345))
                .expect("valid output ports");
        let nodes = parse_input_nodes(SAMPLE_PW_DUMP).expect("valid input nodes");

        // ステレオ (VRChat) -> FL/FR 同士を1対1接続、減衰なし
        let (stereo_pairs, stereo_atten) = compute_link_pairs(&out_ports, &nodes[0].ports);
        assert_eq!(stereo_pairs, vec![(81, 61), (82, 62)]);
        assert!(!stereo_atten);

        // モノラル (Discord) -> L/R両方を単一入力へ接続し -6dB 減衰あり
        let (mono_pairs, mono_atten) = compute_link_pairs(&out_ports, &nodes[2].ports);
        assert_eq!(mono_pairs, vec![(81, 41), (82, 41)]);
        assert!(mono_atten);
    }

    #[test]
    fn builds_stable_target_id_and_prefers_name_over_numeric_id() {
        let nodes = parse_input_nodes(SAMPLE_PW_DUMP).expect("valid input nodes");

        // 安定 ID として数値ではなく node_name を返すこと
        assert_eq!(nodes[0].stable_target_id(), "VRChat.exe");
        assert_eq!(nodes[1].stable_target_id(), "wine64-preloader");
        assert_eq!(nodes[2].stable_target_id(), "Discord");

        // 空文字は VRChat 自動検出
        assert_eq!(select_target_node(&nodes, "").map(|n| n.id), Some(60));
        // ノード名一致
        assert_eq!(
            select_target_node(&nodes, "wine64-preloader").map(|n| n.id),
            Some(50)
        );
        // 表示名一致
        assert_eq!(
            select_target_node(&nodes, "VRChat (VRChat.exe)").map(|n| n.id),
            Some(60)
        );
        // 旧設定の数値 ID 互換フォールバック
        assert_eq!(select_target_node(&nodes, "40").map(|n| n.id), Some(40));

        // node_name が空のノードは display_name へフォールバックする
        let unnamed = PwInputNode {
            id: 99,
            node_name: String::new(),
            display_name: "Custom App".to_string(),
            priority: 0,
            ports: vec![PwPortInfo {
                id: 100,
                channel: "MONO".to_string(),
            }],
        };
        assert_eq!(unnamed.stable_target_id(), "Custom App");
    }
}
