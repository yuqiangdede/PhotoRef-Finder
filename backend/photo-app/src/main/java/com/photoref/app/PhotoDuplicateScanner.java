package com.photoref.app;

import com.photoref.metadata.PhotoRecord;

import java.util.*;

class PhotoDuplicateScanner {
    private static final Comparator<DuplicatePhotoCandidate> KEEP_ORDER =
        Comparator.comparing((DuplicatePhotoCandidate candidate) -> candidate.record().createdAt(), Comparator.reverseOrder())
            .thenComparing(candidate -> candidate.record().id(), Comparator.reverseOrder());

    DuplicateScanResult scan(List<DuplicatePhotoCandidate> photos, double similarityThreshold) {
        if (photos.isEmpty()) {
            return new DuplicateScanResult(similarityThreshold, 0, 0, 0, List.of());
        }

        List<DuplicatePhotoCandidate> sorted = new ArrayList<>(photos);
        sorted.sort(KEEP_ORDER);

        List<DuplicatePhotoGroup> exactGroups = buildExactGroups(sorted);
        Set<String> removedExactIds = exactGroups.stream()
            .flatMap(group -> group.duplicates().stream())
            .map(entry -> entry.photo().id())
            .collect(java.util.stream.Collectors.toCollection(LinkedHashSet::new));

        List<DuplicatePhotoCandidate> survivors = sorted.stream()
            .filter(candidate -> !removedExactIds.contains(candidate.record().id()))
            .toList();
        List<DuplicatePhotoGroup> nearGroups = buildNearGroups(survivors, similarityThreshold);

        List<DuplicatePhotoGroup> groups = new ArrayList<>(exactGroups.size() + nearGroups.size());
        groups.addAll(exactGroups);
        groups.addAll(nearGroups);
        groups.sort(groupComparator());

        int plannedDeleteCount = groups.stream().mapToInt(group -> group.duplicates().size()).sum();
        return new DuplicateScanResult(similarityThreshold, exactGroups.size(), nearGroups.size(), plannedDeleteCount, groups);
    }

    private List<DuplicatePhotoGroup> buildExactGroups(List<DuplicatePhotoCandidate> photos) {
        Map<String, List<DuplicatePhotoCandidate>> bySha = new LinkedHashMap<>();
        for (DuplicatePhotoCandidate candidate : photos) {
            bySha.computeIfAbsent(candidate.record().sha256(), key -> new ArrayList<>()).add(candidate);
        }
        List<DuplicatePhotoGroup> groups = new ArrayList<>();
        for (List<DuplicatePhotoCandidate> group : bySha.values()) {
            if (group.size() < 2) continue;
            group.sort(KEEP_ORDER);
            DuplicatePhotoCandidate keeper = group.get(0);
            List<DuplicatePhotoEntry> duplicates = group.stream().skip(1)
                .map(candidate -> new DuplicatePhotoEntry(candidate.item(), null))
                .toList();
            groups.add(new DuplicatePhotoGroup("EXACT", keeper.item(), duplicates, null));
        }
        return groups;
    }

    private List<DuplicatePhotoGroup> buildNearGroups(List<DuplicatePhotoCandidate> photos, double similarityThreshold) {
        if (photos.size() < 2) return List.of();
        UnionFind unionFind = new UnionFind(photos.size());
        for (int left = 0; left < photos.size(); left++) {
            for (int right = left + 1; right < photos.size(); right++) {
                if (cosineSimilarity(photos.get(left).imageVector(), photos.get(right).imageVector()) >= similarityThreshold) {
                    unionFind.union(left, right);
                }
            }
        }

        Map<Integer, List<DuplicatePhotoCandidate>> components = new LinkedHashMap<>();
        for (int index = 0; index < photos.size(); index++) {
            int root = unionFind.find(index);
            components.computeIfAbsent(root, key -> new ArrayList<>()).add(photos.get(index));
        }

        List<DuplicatePhotoGroup> groups = new ArrayList<>();
        for (List<DuplicatePhotoCandidate> component : components.values()) {
            if (component.size() < 2) continue;
            component.sort(KEEP_ORDER);
            DuplicatePhotoCandidate keeper = component.get(0);
            List<DuplicatePhotoEntry> duplicates = new ArrayList<>();
            Double similarity = null;
            for (int index = 1; index < component.size(); index++) {
                DuplicatePhotoCandidate candidate = component.get(index);
                double score = cosineSimilarity(keeper.imageVector(), candidate.imageVector());
                duplicates.add(new DuplicatePhotoEntry(candidate.item(), score));
                similarity = similarity == null ? score : Math.max(similarity, score);
            }
            groups.add(new DuplicatePhotoGroup("NEAR", keeper.item(), List.copyOf(duplicates), similarity));
        }
        return groups;
    }

    private Comparator<DuplicatePhotoGroup> groupComparator() {
        return Comparator
            .comparing((DuplicatePhotoGroup group) -> group.keeper().createdAt(), Comparator.reverseOrder())
            .thenComparing(group -> group.keeper().id(), Comparator.reverseOrder())
            .thenComparing(DuplicatePhotoGroup::kind);
    }

    static double cosineSimilarity(float[] left, float[] right) {
        if (left.length != right.length) throw new IllegalArgumentException("向量维度不一致");
        double dot = 0.0;
        double leftNorm = 0.0;
        double rightNorm = 0.0;
        for (int index = 0; index < left.length; index++) {
            double l = left[index];
            double r = right[index];
            dot += l * r;
            leftNorm += l * l;
            rightNorm += r * r;
        }
        if (leftNorm == 0.0 || rightNorm == 0.0) throw new IllegalArgumentException("向量不能为空");
        return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
    }

    private static final class UnionFind {
        private final int[] parent;
        private final int[] size;

        private UnionFind(int length) {
            this.parent = new int[length];
            this.size = new int[length];
            for (int index = 0; index < length; index++) {
                parent[index] = index;
                size[index] = 1;
            }
        }

        private int find(int value) {
            if (parent[value] != value) parent[value] = find(parent[value]);
            return parent[value];
        }

        private void union(int left, int right) {
            int rootLeft = find(left);
            int rootRight = find(right);
            if (rootLeft == rootRight) return;
            if (size[rootLeft] < size[rootRight]) {
                int swap = rootLeft;
                rootLeft = rootRight;
                rootRight = swap;
            }
            parent[rootRight] = rootLeft;
            size[rootLeft] += size[rootRight];
        }
    }
}
