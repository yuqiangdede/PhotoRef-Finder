package com.photoref.app;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
    "photo.data-dir=target/test-data",
    "photo.image-dir=target/test-pics",
    "photo.inference-url=http://127.0.0.1:1",
    "photo.taxonomy-path=../../config/taxonomy.yml"
})
@AutoConfigureMockMvc
class ApplicationSmokeTest {
    @Autowired MockMvc mvc;

    @Test
    void healthReportsProjectDatabaseAndDegradedInference() throws Exception {
        mvc.perform(get("/api/v1/health"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.database").value(true))
            .andExpect(jsonPath("$.status").value("degraded"));
    }

    @Test
    void deletingUnknownPhotoReturns404() throws Exception {
        mvc.perform(delete("/api/v1/photos/missing"))
            .andExpect(status().isNotFound());
    }

    @Test
    void listPhotosReturnsEmptyArrayWhenDatabaseIsEmpty() throws Exception {
        mvc.perform(get("/api/v1/photos"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$").isArray())
            .andExpect(jsonPath("$.length()").value(0));
    }

    @Test
    void taxonomyEndpointReturnsCategoriesFromYaml() throws Exception {
        mvc.perform(get("/api/v1/taxonomy"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.categories").isArray())
            .andExpect(jsonPath("$.categories[0].key").value("scene"))
            .andExpect(jsonPath("$.categories[0].label").value("场景"))
            .andExpect(jsonPath("$.categories[0].tags[*]", hasItem("街道")))
            .andExpect(jsonPath("$.categories[*].key", hasItem("theme")))
            .andExpect(jsonPath("$.categories[*].key", hasItem("activity")))
            .andExpect(jsonPath("$.categories[*].key", hasItem("element")));
    }
}
