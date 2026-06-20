package com.photoref.display;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class DisplayMapperTest {
    @Test
    void mediaUrlPreservesNestedDatePath() {
        assertThat(DisplayMapper.mediaUrl("2026/06/20/abc.jpg")).isEqualTo("/media/2026/06/20/abc.jpg");
    }

    @Test
    void mediaUrlKeepsLegacyUuidPrefixPath() {
        assertThat(DisplayMapper.mediaUrl("ab/abc.jpg")).isEqualTo("/media/ab/abc.jpg");
    }

    @Test
    void mediaUrlNormalizesWindowsSeparators() {
        assertThat(DisplayMapper.mediaUrl("2026\\06\\20\\abc.jpg")).isEqualTo("/media/2026/06/20/abc.jpg");
    }

    @Test
    void mediaUrlRejectsUnsafePaths() {
        assertThatThrownBy(() -> DisplayMapper.mediaUrl("../etc/passwd"))
            .isInstanceOf(IllegalArgumentException.class)
            .hasMessageContaining("非法图片路径");
        assertThatThrownBy(() -> DisplayMapper.mediaUrl("/abs/path.jpg"))
            .isInstanceOf(IllegalArgumentException.class)
            .hasMessageContaining("非法图片路径");
    }
}
