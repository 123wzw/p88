use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use rayon::prelude::*;

use crate::FastaSequence;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TreeNode {
    pub id: usize,
    pub name: Option<String>,
    pub children: Vec<usize>,
    pub parent: Option<usize>,
    pub branch_length: Option<f64>,
    pub bootstrap: Option<f64>,
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PhylogeneticTree {
    pub nodes: Vec<TreeNode>,
    pub root: Option<usize>,
    pub leaf_count: usize,
}

impl PhylogeneticTree {
    pub fn new() -> Self {
        Self {
            nodes: Vec::new(),
            root: None,
            leaf_count: 0,
        }
    }

    pub fn add_node(&mut self, name: Option<String>, branch_length: Option<f64>) -> usize {
        let id = self.nodes.len();
        self.nodes.push(TreeNode {
            id,
            name,
            children: Vec::new(),
            parent: None,
            branch_length,
            bootstrap: None,
            x: 0.0,
            y: 0.0,
        });
        if name.is_some() {
            self.leaf_count += 1;
        }
        id
    }

    pub fn add_child(&mut self, parent_id: usize, child_id: usize) {
        self.nodes[parent_id].children.push(child_id);
        self.nodes[child_id].parent = Some(parent_id);
    }

    pub fn to_newick(&self) -> String {
        if let Some(root) = self.root {
            format!("{};", self.newick_recursive(root))
        } else {
            String::new()
        }
    }

    fn newick_recursive(&self, node_id: usize) -> String {
        let node = &self.nodes[node_id];
        if node.children.is_empty() {
            let mut s = node.name.clone().unwrap_or_default();
            if let Some(bl) = node.branch_length {
                s.push_str(&format!(":{.6}", bl));
            }
            s
        } else {
            let children: Vec<String> = node.children
                .iter()
                .map(|&c| self.newick_recursive(c))
                .collect();
            let mut s = format!("({})", children.join(","));
            if let Some(bs) = node.bootstrap {
                s.push_str(&format!("{:.2}", bs));
            }
            if let Some(bl) = node.branch_length {
                s.push_str(&format!(":{.6}", bl));
            }
            s
        }
    }

    pub fn layout_rectangular(&mut self, width: f64, height: f64) {
        if self.root.is_none() { return; }

        let mut leaf_order = 0usize;
        self.calculate_leaf_positions(self.root.unwrap(), 0.0, height, &mut leaf_order);
        self.calculate_internal_positions(self.root.unwrap(), width);
    }

    pub fn layout_radial(&mut self, radius: f64) {
        if self.root.is_none() { return; }

        let total_leaves = self.leaf_count as f64;
        let mut leaf_angle = 0.0;
        self.calculate_radial_leaf_positions(self.root.unwrap(), radius, total_leaves, &mut leaf_angle);
        self.calculate_radial_internal_positions(self.root.unwrap(), 0.0);
    }

    fn calculate_leaf_positions(&mut self, node_id: usize, y_start: f64, y_end: f64, leaf_order: &mut usize) -> f64 {
        let node = &mut self.nodes[node_id];
        if node.children.is_empty() {
            node.y = y_start + (y_end - y_start) * (*leaf_order as f64 / (self.leaf_count.max(1) as f64 - 1.0));
            node.x = 0.0;
            *leaf_order += 1;
            node.y
        } else {
            let mut child_ys = Vec::new();
            for &child_id in node.children.clone() {
                let y = self.calculate_leaf_positions(child_id, y_start, y_end, leaf_order);
                child_ys.push(y);
            }
            let avg_y = child_ys.iter().sum::<f64>() / child_ys.len() as f64;
            node.y = avg_y;
            node.x = 0.0;
            avg_y
        }
    }

    fn calculate_internal_positions(&mut self, node_id: usize, max_depth: f64) -> f64 {
        let node = &self.nodes[node_id].clone();
        if node.children.is_empty() {
            self.nodes[node_id].x = max_depth + node.branch_length.unwrap_or(0.0);
            max_depth + node.branch_length.unwrap_or(0.0)
        } else {
            let mut child_max = 0.0;
            for &child_id in &node.children {
                let depth = self.calculate_internal_positions(child_id, max_depth + node.branch_length.unwrap_or(0.0));
                child_max = child_max.max(depth);
            }
            self.nodes[node_id].x = max_depth + node.branch_length.unwrap_or(0.0);
            child_max
        }
    }

    fn calculate_radial_leaf_positions(&mut self, node_id: usize, radius: f64, total_leaves: f64, leaf_angle: &mut f64) -> f64 {
        let node = &mut self.nodes[node_id];
        if node.children.is_empty() {
            let angle = 2.0 * std::f64::consts::PI * (*leaf_angle / total_leaves) - std::f64::consts::FRAC_PI_2;
            node.x = radius * angle.cos();
            node.y = radius * angle.sin();
            *leaf_angle += 1.0;
            angle
        } else {
            let mut child_angles = Vec::new();
            for &child_id in node.children.clone() {
                let angle = self.calculate_radial_leaf_positions(child_id, radius, total_leaves, leaf_angle);
                child_angles.push(angle);
            }
            let avg_angle = child_angles.iter().sum::<f64>() / child_angles.len() as f64;
            node.x = 0.0;
            node.y = 0.0;
            avg_angle
        }
    }

    fn calculate_radial_internal_positions(&mut self, node_id: usize, current_radius: f64) -> f64 {
        let node = &self.nodes[node_id].clone();
        if node.children.is_empty() {
            let new_radius = current_radius + node.branch_length.unwrap_or(0.0);
            let angle = node.y.atan2(node.x);
            self.nodes[node_id].x = new_radius * angle.cos();
            self.nodes[node_id].y = new_radius * angle.sin();
            new_radius
        } else {
            let mut child_max = 0.0;
            let new_radius = current_radius + node.branch_length.unwrap_or(0.0);
            for &child_id in &node.children {
                let r = self.calculate_radial_internal_positions(child_id, new_radius);
                child_max = child_max.max(r);
            }
            let avg_x: f64 = node.children.iter().map(|&c| self.nodes[c].x).sum::<f64>() / node.children.len() as f64;
            let avg_y: f64 = node.children.iter().map(|&c| self.nodes[c].y).sum::<f64>() / node.children.len() as f64;
            let angle = avg_y.atan2(avg_x);
            self.nodes[node_id].x = new_radius * angle.cos();
            self.nodes[node_id].y = new_radius * angle.sin();
            child_max
        }
    }
}

pub fn compute_distance_matrix(sequences: &[FastaSequence]) -> Vec<Vec<f64>> {
    let n = sequences.len();
    let mut dist = vec![vec![0.0; n]; n];

    dist.par_iter_mut().enumerate().for_each(|(i, row)| {
        for j in (i + 1)..n {
            let d = pairwise_distance(&sequences[i].sequence, &sequences[j].sequence);
            row[j] = d;
        }
    });

    for i in 0..n {
        for j in 0..i {
            dist[i][j] = dist[j][i];
        }
    }

    dist
}

fn pairwise_distance(a: &[u8], b: &[u8]) -> f64 {
    let len = a.len().min(b.len());
    let mut differences = 0usize;
    let mut valid = 0usize;

    for i in 0..len {
        if a[i] != b'-' && b[i] != b'-' {
            valid += 1;
            if a[i] != b[i] {
                differences += 1;
            }
        }
    }

    if valid == 0 {
        return 1.0;
    }

    let p = differences as f64 / valid as f64;
    let corrected = -0.75 * (1.0 - 4.0 * p / 3.0).ln();
    corrected.max(0.0)
}

pub fn neighbor_joining(distances: &[Vec<f64>], labels: &[String]) -> PhylogeneticTree {
    let n = distances.len();
    let mut tree = PhylogeneticTree::new();
    let mut active = (0..n).collect::<Vec<_>>();
    let mut node_map: HashMap<usize, usize> = HashMap::new();

    for &i in &active {
        let id = tree.add_node(Some(labels[i].clone()), None);
        node_map.insert(i, id);
    }

    let mut dist = distances.to_vec();

    while active.len() > 2 {
        let m = active.len();
        let mut q = vec![vec![0.0; m]; m];

        for i in 0..m {
            for j in 0..m {
                if i != j {
                    let sum_i: f64 = (0..m).filter(|&k| k != i).map(|k| dist[i][k]).sum();
                    let sum_j: f64 = (0..m).filter(|&k| k != j).map(|k| dist[j][k]).sum();
                    q[i][j] = (m - 2) as f64 * dist[i][j] - sum_i - sum_j;
                }
            }
        }

        let mut min_q = f64::INFINITY;
        let mut min_i = 0;
        let mut min_j = 1;

        for i in 0..m {
            for j in (i + 1)..m {
                if q[i][j] < min_q {
                    min_q = q[i][j];
                    min_i = i;
                    min_j = j;
                }
            }
        }

        let sum_i: f64 = (0..m).filter(|&k| k != min_i).map(|k| dist[min_i][k]).sum();
        let sum_j: f64 = (0..m).filter(|&k| k != min_j).map(|k| dist[min_j][k]).sum();

        let bl_i = (dist[min_i][min_j] + sum_i - sum_j) / (2.0 * (m - 2) as f64);
        let bl_j = dist[min_i][min_j] - bl_i;

        let new_node_id = tree.add_node(None, None);
        let node_i = node_map[&active[min_i]];
        let node_j = node_map[&active[min_j]];

        tree.nodes[node_i].branch_length = Some(bl_i.max(0.0));
        tree.nodes[node_j].branch_length = Some(bl_j.max(0.0));
        tree.add_child(new_node_id, node_i);
        tree.add_child(new_node_id, node_j);

        let mut new_dist = vec![vec![0.0; m - 1]; m - 1];
        let mut new_active = Vec::new();
        let mut idx = 0;

        for k in 0..m {
            if k != min_i && k != min_j {
                new_active.push(active[k]);
                idx += 1;
            }
        }
        new_active.push(usize::MAX);
        let new_idx = new_active.len() - 1;

        for ki in 0..m - 1 {
            for kj in 0..m - 1 {
                if ki == new_idx || kj == new_idx {
                    let orig_k = if ki == new_idx { kj } else { ki };
                    let mut old_k = 0;
                    let mut count = 0;
                    for k in 0..m {
                        if k != min_i && k != min_j {
                            if count == orig_k {
                                old_k = k;
                                break;
                            }
                            count += 1;
                        }
                    }
                    let d = (dist[old_k][min_i] + dist[old_k][min_j] - dist[min_i][min_j]) / 2.0;
                    new_dist[ki][kj] = d;
                    new_dist[kj][ki] = d;
                } else {
                    let mut old_i = 0;
                    let mut old_j = 0;
                    let mut count_i = 0;
                    let mut count_j = 0;
                    for k in 0..m {
                        if k != min_i && k != min_j {
                            if count_i == ki { old_i = k; }
                            if count_j == kj { old_j = k; }
                            count_i += 1;
                            count_j += 1;
                        }
                    }
                    new_dist[ki][kj] = dist[old_i][old_j];
                }
            }
        }

        node_map.remove(&active[min_i]);
        node_map.remove(&active[min_j]);
        node_map.insert(usize::MAX, new_node_id);

        active = new_active;
        dist = new_dist;
    }

    if active.len() == 2 {
        let root_id = tree.add_node(None, None);
        let node0 = node_map[&active[0]];
        let node1 = node_map[&active[1]];

        let bl = dist[0][1] / 2.0;
        tree.nodes[node0].branch_length = Some(bl);
        tree.nodes[node1].branch_length = Some(bl);
        tree.add_child(root_id, node0);
        tree.add_child(root_id, node1);
        tree.root = Some(root_id);
    }

    tree
}

pub fn rapid_nj(distances: &[Vec<f64>], labels: &[String]) -> PhylogeneticTree {
    let n = distances.len();
    let mut tree = PhylogeneticTree::new();
    let mut active = (0..n).collect::<Vec<_>>();
    let mut node_map: HashMap<usize, usize> = HashMap::new();

    for &i in &active {
        let id = tree.add_node(Some(labels[i].clone()), None);
        node_map.insert(i, id);
    }

    let mut dist = distances.to_vec();
    let mut row_sums: Vec<f64> = dist.iter().map(|row| row.iter().sum()).collect();

    while active.len() > 2 {
        let m = active.len();
        let mut min_q = f64::INFINITY;
        let mut min_i = 0;
        let mut min_j = 1;

        for i in 0..m {
            for j in (i + 1)..m {
                let q = (m - 2) as f64 * dist[i][j] - row_sums[i] - row_sums[j];
                if q < min_q {
                    min_q = q;
                    min_i = i;
                    min_j = j;
                }
            }
        }

        let bl_i = (dist[min_i][min_j] + row_sums[min_i] - row_sums[min_j]) / (2.0 * (m - 2) as f64);
        let bl_j = dist[min_i][min_j] - bl_i;

        let new_node_id = tree.add_node(None, None);
        let node_i = node_map[&active[min_i]];
        let node_j = node_map[&active[min_j]];

        tree.nodes[node_i].branch_length = Some(bl_i.max(0.0));
        tree.nodes[node_j].branch_length = Some(bl_j.max(0.0));
        tree.add_child(new_node_id, node_i);
        tree.add_child(new_node_id, node_j);

        let mut new_dist = vec![vec![0.0; m - 1]; m - 1];
        let mut new_active = Vec::new();
        let mut new_row_sums = vec![0.0; m - 1];

        let mut idx = 0;
        for k in 0..m {
            if k != min_i && k != min_j {
                new_active.push(active[k]);
                let d = (dist[k][min_i] + dist[k][min_j] - dist[min_i][min_j]) / 2.0;
                new_dist[idx][m - 2] = d;
                new_dist[m - 2][idx] = d;
                new_row_sums[idx] = 0.0;
                for k2 in 0..m {
                    if k2 != min_i && k2 != min_j {
                        let mut idx2 = 0;
                        for k3 in 0..m {
                            if k3 != min_i && k3 != min_j {
                                if k3 == k2 { break; }
                                idx2 += 1;
                            }
                        }
                        new_dist[idx][idx2] = dist[k][k2];
                        new_row_sums[idx] += dist[k][k2];
                    }
                }
                new_row_sums[idx] += d;
                new_row_sums[m - 2] += d;
                idx += 1;
            }
        }
        new_active.push(usize::MAX);
        node_map.remove(&active[min_i]);
        node_map.remove(&active[min_j]);
        node_map.insert(usize::MAX, new_node_id);

        active = new_active;
        dist = new_dist;
        row_sums = new_row_sums;
    }

    if active.len() == 2 {
        let root_id = tree.add_node(None, None);
        let node0 = node_map[&active[0]];
        let node1 = node_map[&active[1]];

        let bl = dist[0][1] / 2.0;
        tree.nodes[node0].branch_length = Some(bl);
        tree.nodes[node1].branch_length = Some(bl);
        tree.add_child(root_id, node0);
        tree.add_child(root_id, node1);
        tree.root = Some(root_id);
    }

    tree
}

pub fn parse_newick(newick: &str) -> Result<PhylogeneticTree, String> {
    let mut tree = PhylogeneticTree::new();
    let mut pos = 0usize;
    let chars: Vec<char> = newick.chars().collect();

    fn parse_subtree(
        chars: &[char],
        pos: &mut usize,
        tree: &mut PhylogeneticTree,
        parent: Option<usize>,
        _depth: usize,
    ) -> Result<usize, String> {
        while *pos < chars.len() && chars[*pos].is_whitespace() {
            *pos += 1;
        }

        if *pos >= chars.len() {
            return Err("Unexpected end of input".to_string());
        }

        let node_id = if chars[*pos] == '(' {
            *pos += 1;
            let internal_id = tree.add_node(None, None);

            let child = parse_subtree(chars, pos, tree, Some(internal_id), 0)?;
            tree.add_child(internal_id, child);

            while *pos < chars.len() && chars[*pos] == ',' {
                *pos += 1;
                let child = parse_subtree(chars, pos, tree, Some(internal_id), 0)?;
                tree.add_child(internal_id, child);
            }

            if *pos < chars.len() && chars[*pos] == ')' {
                *pos += 1;
            } else {
                return Err("Expected ')'".to_string());
            }

            internal_id
        } else {
            let mut name = String::new();
            while *pos < chars.len()
                && chars[*pos] != ':'
                && chars[*pos] != ';'
                && chars[*pos] != ','
                && chars[*pos] != ')'
            {
                if !chars[*pos].is_whitespace() {
                    name.push(chars[*pos]);
                }
                *pos += 1;
            }

            tree.add_node(Some(name), None)
        };

        let mut bootstrap = None;
        if *pos < chars.len() && chars[*pos] != ':' && chars[*pos] != ';' && chars[*pos] != ',' && chars[*pos] != ')' {
            let mut bs = String::new();
            while *pos < chars.len()
                && chars[*pos] != ':'
                && chars[*pos] != ';'
                && chars[*pos] != ','
                && chars[*pos] != ')'
            {
                bs.push(chars[*pos]);
                *pos += 1;
            }
            if let Ok(bs_val) = bs.parse::<f64>() {
                bootstrap = Some(bs_val);
            }
        }

        if let Some(node) = tree.nodes.get_mut(node_id) {
            node.bootstrap = bootstrap;
        }

        if *pos < chars.len() && chars[*pos] == ':' {
            *pos += 1;
            let mut bl = String::new();
            while *pos < chars.len()
                && chars[*pos] != ';'
                && chars[*pos] != ','
                && chars[*pos] != ')'
            {
                bl.push(chars[*pos]);
                *pos += 1;
            }
            if let Ok(bl_val) = bl.trim().parse::<f64>() {
                if let Some(node) = tree.nodes.get_mut(node_id) {
                    node.branch_length = Some(bl_val);
                }
            }
        }

        tree.nodes[node_id].parent = parent;
        Ok(node_id)
    }

    while pos < chars.len() && chars[pos].is_whitespace() {
        pos += 1;
    }

    if pos < chars.len() && chars[pos] == '#' {
        while pos < chars.len() && chars[pos] != '\n' {
            pos += 1;
        }
    }

    let root_id = parse_subtree(&chars, &mut pos, &mut tree, None, 0)?;
    tree.root = Some(root_id);

    while pos < chars.len() && chars[pos] != ';' {
        pos += 1;
    }

    Ok(tree)
}

pub fn bootstrap(
    sequences: &[FastaSequence],
    n_bootstrap: u32,
    method: &str,
) -> HashMap<(String, String), f64> {
    let seq_len = sequences[0].sequence.len();
    let labels: Vec<String> = sequences.iter().map(|s| s.name.clone()).collect();

    let mut support: HashMap<(String, String), u32> = HashMap::new();

    for _ in 0..n_bootstrap {
        let mut resampled = Vec::new();
        for seq in sequences {
            let mut new_seq = Vec::with_capacity(seq_len);
            for _ in 0..seq_len {
                let idx = rand::random::<usize>() % seq_len;
                new_seq.push(seq.sequence[idx]);
            }
            resampled.push(FastaSequence {
                name: seq.name.clone(),
                sequence: new_seq,
            });
        }

        let dist = compute_distance_matrix(&resampled);
        let tree = match method {
            "rapidnj" => rapid_nj(&dist, &labels),
            _ => neighbor_joining(&dist, &labels),
        };

        collect_partitions(&tree, &labels, &mut support);
    }

    support
        .into_iter()
        .map(|(k, v)| (k, v as f64 / n_bootstrap as f64))
        .collect()
}

fn collect_partitions(
    tree: &PhylogeneticTree,
    _labels: &[String],
    support: &mut HashMap<(String, String), u32>,
) {
    fn get_leaves(
        tree: &PhylogeneticTree,
        node_id: usize,
        leaves: &mut Vec<String>,
    ) {
        let node = &tree.nodes[node_id];
        if node.children.is_empty() {
            if let Some(name) = &node.name {
                leaves.push(name.clone());
            }
        } else {
            for &child in &node.children {
                get_leaves(tree, child, leaves);
            }
        }
    }

    if let Some(root) = tree.root {
        for &child in &tree.nodes[root].children {
            let mut leaves = Vec::new();
            get_leaves(tree, child, &mut leaves);
            leaves.sort();
            for i in 0..leaves.len() {
                for j in (i + 1)..leaves.len() {
                    *support.entry((leaves[i].clone(), leaves[j].clone())).or_insert(0) += 1;
                }
            }
        }
    }
}

pub fn export_nexus(tree: &PhylogeneticTree, taxa: &[String]) -> String {
    let mut nexus = String::new();
    nexus.push_str("#NEXUS\n\n");
    nexus.push_str("BEGIN TAXA;\n");
    nexus.push_str(&format!("  DIMENSIONS NTAX={};\n", taxa.len()));
    nexus.push_str("  TAXLABELS\n");
    for taxon in taxa {
        nexus.push_str(&format!("    {}\n", taxon));
    }
    nexus.push_str("  ;\n");
    nexus.push_str("END;\n\n");
    nexus.push_str("BEGIN TREES;\n");
    nexus.push_str("  TREE tree = [&R] ");
    nexus.push_str(&tree.to_newick());
    nexus.push_str("\nEND;\n");
    nexus
}

pub fn export_phylip(sequences: &[FastaSequence]) -> String {
    let mut phylip = String::new();
    phylip.push_str(&format!("{} {}\n", sequences.len(), sequences[0].sequence.len()));
    for seq in sequences {
        let name = if seq.name.len() > 10 {
            seq.name[..10].to_string()
        } else {
            format!("{:<10}", seq.name)
        };
        phylip.push_str(&format!("{} {}\n", name, String::from_utf8_lossy(&seq.sequence)));
    }
    phylip
}

pub fn export_svg(tree: &PhylogeneticTree, width: f64, height: f64, layout: &str) -> String {
    let mut tree = tree.clone();
    if layout == "radial" {
        tree.layout_radial(width.min(height) / 2.0 - 50.0);
    } else {
        tree.layout_rectangular(width - 150.0, height - 50.0);
    }

    let min_x = tree.nodes.iter().map(|n| n.x).fold(f64::INFINITY, f64::min);
    let max_x = tree.nodes.iter().map(|n| n.x).fold(f64::NEG_INFINITY, f64::max);
    let min_y = tree.nodes.iter().map(|n| n.y).fold(f64::INFINITY, f64::min);
    let max_y = tree.nodes.iter().map(|n| n.y).fold(f64::NEG_INFINITY, f64::max);

    let offset_x = 50.0 - min_x;
    let offset_y = 50.0 - min_y;
    let _scale_x = (width - 200.0) / (max_x - min_x).max(1.0);
    let scale_y = (height - 100.0) / (max_y - min_y).max(1.0);

    let mut svg = String::new();
    svg.push_str(&format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"{}\" height=\"{}\" viewBox=\"0 0 {} {}\">\n",
        width, height, width, height
    ));
    svg.push_str("  <style>\n");
    svg.push_str("    .branch { stroke: #333; stroke-width: 1.5; fill: none; }\n");
    svg.push_str("    .node { fill: #4a90d9; }\n");
    svg.push_str("    .leaf-label { font-family: Arial; font-size: 12px; fill: #333; }\n");
    svg.push_str("    .bootstrap { font-family: Arial; font-size: 10px; fill: #e74c3c; }\n");
    svg.push_str("  </style>\n");

    for node in &tree.nodes {
        let x1 = node.x + offset_x;
        let y1 = node.y * scale_y + offset_y;

        for &child_id in &node.children {
            let child = &tree.nodes[child_id];
            let x2 = child.x + offset_x;
            let y2 = child.y * scale_y + offset_y;

            if layout == "radial" {
                svg.push_str(&format!(
                    "    <path class=\"branch\" d=\"M {},{} L {},{} L {},{}\" />\n",
                    x1, y1, x2, y1, x2, y2
                ));
            } else {
                svg.push_str(&format!(
                    "    <path class=\"branch\" d=\"M {},{} L {},{} L {},{}\" />\n",
                    x1, y1, x2, y1, x2, y2
                ));
            }
        }

        svg.push_str(&format!(
            "    <circle class=\"node\" cx=\"{}\" cy=\"{}\" r=\"3\" />\n",
            x1, y1
        ));

        if let Some(name) = &node.name {
            svg.push_str(&format!(
                "    <text class=\"leaf-label\" x=\"{}\" y=\"{}\" dy=\"4\">{}</text>\n",
                x1 + 8.0, y1, name
            ));
        }

        if let Some(bs) = node.bootstrap {
            if node.children.len() >= 2 {
                svg.push_str(&format!(
                    "    <text class=\"bootstrap\" x=\"{}\" y=\"{}\" dy=\"-6\">{:.0}</text>\n",
                    x1, y1, bs
                ));
            }
        }
    }

    svg.push_str("</svg>\n");
    svg
}
