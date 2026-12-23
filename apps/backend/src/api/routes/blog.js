import express from "express";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import {
  protect,
  admin,
  optionalAuth,
} from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";

const router = express.Router();

const NOT_DELETED_SQL =
  "deleted_at IS NULL AND COALESCE(is_deleted, false) = false";

const isAdminRequestUser = (req) => {
  const user = req?.user;
  if (!user) return false;
  const role = String(user.role || "").toLowerCase();
  return Boolean(
    role === "admin" ||
    role === "superadmin" ||
    role === "super_admin" ||
    user.isAdmin === true ||
    user.is_admin === true,
  );
};

// @route   GET /api/blogs
// @desc    Get all published blog posts
// @access  Public
router.get("/", async (req, res) => {
  try {
    const {
      category,
      search,
      q,
      featured,
      page,
      limit = 20,
      offset = 0,
    } = req.query;
    const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const parsedPage =
      page !== undefined ? Math.max(parseInt(page, 10) || 1, 1) : null;
    const parsedOffset =
      parsedPage !== null
        ? (parsedPage - 1) * parsedLimit
        : Math.max(parseInt(offset, 10) || 0, 0);

    const conditions = [NOT_DELETED_SQL, "status = 'published'"];
    const params = [];

    const categoryFilter =
      category && category !== "all" ? String(category).trim() : null;
    if (categoryFilter) {
      params.push(categoryFilter);
      conditions.push(`category = $${params.length}`);
    }

    if (featured === "true") {
      conditions.push("COALESCE(is_featured, false) = true");
    }

    const searchTerm = String(search ?? q ?? "").trim();
    if (searchTerm) {
      params.push(`%${searchTerm}%`);
      conditions.push(
        `(title ILIKE $${params.length} OR COALESCE(excerpt, '') ILIKE $${params.length} OR COALESCE(content, '') ILIKE $${params.length})`,
      );
    }

    const whereSql = conditions.join(" AND ");
    const countQuery = `SELECT COUNT(*)::int AS total FROM blogs WHERE ${whereSql}`;
    const dataQuery = `
      SELECT *
      FROM blogs
      WHERE ${whereSql}
      ORDER BY COALESCE(is_featured, false) DESC, published_at DESC NULLS LAST, created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const [{ rows: countRows }, { rows: blogs }] = await Promise.all([
      pool.query(countQuery, params),
      pool.query(dataQuery, [...params, parsedLimit, parsedOffset]),
    ]);

    const total = countRows[0]?.total ?? blogs.length;
    const currentPage =
      parsedPage ?? Math.floor(parsedOffset / parsedLimit) + 1;

    res.json({
      success: true,
      data: blogs,
      count: blogs.length,
      total,
      pagination: {
        page: currentPage,
        limit: parsedLimit,
        offset: parsedOffset,
        total,
        totalPages: Math.ceil(total / parsedLimit),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/blogs/categories
// @desc    Get all blog categories (supports includeDrafts=true for admins)
// @access  Public / Admin with includeDrafts=true
router.get("/categories", optionalAuth, async (req, res) => {
  try {
    const includeDrafts =
      req.query.includeDrafts === "true" && isAdminRequestUser(req);
    const statusClause = includeDrafts ? "" : "AND status = 'published'";

    const { rows } = await pool.query(`
      SELECT DISTINCT category
      FROM blogs
      WHERE ${NOT_DELETED_SQL}
        ${statusClause}
        AND category IS NOT NULL AND TRIM(category) != ''
      ORDER BY category ASC
    `);
    const categories = rows.map((r) => r.category);

    res.json({
      success: true,
      data: categories,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/blogs/admin/list
// @desc    Get all blog posts (Admin - including drafts)
// @access  Private/Admin
router.get("/admin/list", protect, admin, async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      offset: rawOffset,
      category,
      status,
      search,
      q,
      featured,
    } = req.query;
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const limitNum = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
    const offset =
      rawOffset !== undefined
        ? Math.max(parseInt(rawOffset, 10) || 0, 0)
        : (pageNum - 1) * limitNum;

    const conditions = [NOT_DELETED_SQL];
    const params = [];

    const categoryFilter =
      category && category !== "all" ? String(category).trim() : null;
    if (categoryFilter) {
      params.push(categoryFilter);
      conditions.push(`category = $${params.length}`);
    }

    const statusFilter =
      status && status !== "all" ? String(status).trim() : null;
    if (statusFilter) {
      params.push(statusFilter);
      conditions.push(`status = $${params.length}`);
    }

    if (featured === "true") {
      conditions.push("COALESCE(is_featured, false) = true");
    } else if (featured === "false") {
      conditions.push("COALESCE(is_featured, false) = false");
    }

    const searchTerm = String(search ?? q ?? "").trim();
    if (searchTerm) {
      params.push(`%${searchTerm}%`);
      conditions.push(
        `(title ILIKE $${params.length} OR COALESCE(excerpt, '') ILIKE $${params.length} OR COALESCE(author_name, '') ILIKE $${params.length})`,
      );
    }

    const whereSql = conditions.join(" AND ");
    const countQuery = `SELECT COUNT(*)::int AS total FROM blogs WHERE ${whereSql}`;
    const dataQuery = `
      SELECT *
      FROM blogs
      WHERE ${whereSql}
      ORDER BY created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const [{ rows: countRows }, { rows: paginated }] = await Promise.all([
      pool.query(countQuery, params),
      pool.query(dataQuery, [...params, limitNum, offset]),
    ]);

    const total = countRows[0]?.total ?? paginated.length;

    res.json({
      success: true,
      data: paginated,
      count: paginated.length,
      total,
      pagination: {
        page: pageNum,
        limit: limitNum,
        offset,
        total,
        totalPages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

async function findBlogByIdOrSlug(id) {
  let blog = null;
  if (/^\d+$/.test(String(id))) {
    blog = await dbHelpers.findById("blogs", parseInt(id, 10));
  }
  if (!blog) {
    const { rows } = await pool.query(
      `SELECT * FROM blogs WHERE slug = $1 AND ${NOT_DELETED_SQL} LIMIT 1`,
      [id],
    );
    blog = rows[0] || null;
  }
  if (
    !blog ||
    blog.deletedAt ||
    blog.deleted_at ||
    blog.isDeleted ||
    blog.is_deleted
  ) {
    return null;
  }
  return blog;
}

// @route   GET /api/blogs/admin/:id
// @desc    Admin preview of any non-deleted blog post (including drafts)
// @access  Private/Admin
router.get("/admin/:id", protect, admin, async (req, res) => {
  try {
    const blog = await findBlogByIdOrSlug(req.params.id);
    if (!blog) {
      return res.status(404).json({
        success: false,
        message: "Blog post not found",
      });
    }
    res.json({ success: true, data: blog });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   GET /api/blogs/:id
// @desc    Get single published blog post (authenticated admins may preview drafts)
// @access  Public (published) / Admin (preview)
router.get("/:id", optionalAuth, async (req, res) => {
  try {
    const blog = await findBlogByIdOrSlug(req.params.id);
    if (!blog) {
      return res.status(404).json({
        success: false,
        message: "Blog post not found",
      });
    }

    const isAdminPreview = isAdminRequestUser(req);
    if (!isAdminPreview && blog.status !== "published") {
      return res.status(404).json({
        success: false,
        message: "Blog post not found",
      });
    }

    res.json({
      success: true,
      data: blog,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// ===== BLOG ADMIN CRUD OPERATIONS =====
// @route   POST /api/blogs
// @desc    Create a new blog post (Admin)
// @access  Private/Admin
router.post("/", protect, admin, async (req, res) => {
  try {
    const {
      title,
      slug,
      content,
      excerpt,
      category,
      tags,
      featuredImage,
      featured_image,
      authorName,
      author_name,
      isFeatured,
      is_featured,
      status = "published",
    } = req.body;

    const trimmedTitle = String(title || "").trim();
    const rawContent = content == null ? "" : String(content);
    const isDraft = String(status).toLowerCase() === "draft";
    if (!trimmedTitle || (!isDraft && !rawContent.trim())) {
      return res.status(400).json({
        success: false,
        message: isDraft
          ? "Title is required"
          : "Title and content are required",
      });
    }

    const blogSlug =
      String(slug || "").trim() ||
      trimmedTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");

    // Check if slug already exists
    const { rows: existingBlogs } = await pool.query(
      `SELECT id FROM blogs WHERE slug = $1 AND ${NOT_DELETED_SQL} LIMIT 1`,
      [blogSlug],
    );
    if (existingBlogs.length > 0) {
      return res.status(400).json({
        success: false,
        message: "A blog post with this slug already exists",
      });
    }

    const insertPayload = {
      title: trimmedTitle,
      slug: blogSlug,
      content: rawContent,
      excerpt: excerpt || "",
      category: category || "",
      tags: Array.isArray(tags) ? tags : [],
      featured_image: (featuredImage ?? featured_image) || "",
      status,
      author_id: req.user.id,
      is_deleted: false,
      is_featured: Boolean(isFeatured ?? is_featured ?? false),
      published_at: status === "published" ? new Date().toISOString() : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    const resolvedAuthorName = authorName ?? author_name;
    if (resolvedAuthorName !== undefined) {
      insertPayload.author_name = resolvedAuthorName;
    } else if (req.user?.name) {
      insertPayload.author_name = req.user.name;
    }

    const newBlog = await dbHelpers.insertOne("blogs", insertPayload);

    res.status(201).json({
      success: true,
      data: newBlog,
      message: "Blog post created successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   PUT /api/blogs/:id
// @desc    Update a blog post (Admin)
// @access  Private/Admin
router.put("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      slug,
      content,
      excerpt,
      category,
      tags,
      featuredImage,
      featured_image,
      authorName,
      author_name,
      isFeatured,
      is_featured,
      status,
    } = req.body;

    const blog = await dbHelpers.findById("blogs", id);
    if (
      !blog ||
      blog.deletedAt ||
      blog.deleted_at ||
      blog.isDeleted ||
      blog.is_deleted
    ) {
      return res.status(404).json({
        success: false,
        message: "Blog post not found",
      });
    }

    const targetStatus = status !== undefined ? status : blog.status;
    if (String(targetStatus).toLowerCase() === "published") {
      const effectiveContent = content !== undefined ? content : blog.content;
      if (
        effectiveContent !== undefined &&
        !String(effectiveContent || "").trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Content is required before publishing a blog post",
        });
      }
    }

    const updateData = { updated_at: new Date().toISOString() };

    if (title !== undefined) {
      const trimmedTitle = String(title).trim();
      if (!trimmedTitle) {
        return res.status(400).json({
          success: false,
          message: "Blog title cannot be empty",
        });
      }
      updateData.title = trimmedTitle;
    }

    if (slug !== undefined) {
      const trimmedSlug = String(slug).trim();
      if (!trimmedSlug) {
        return res.status(400).json({
          success: false,
          message: "Blog slug cannot be empty",
        });
      }
      if (trimmedSlug !== blog.slug) {
        const { rows: existingBlogs } = await pool.query(
          `SELECT id FROM blogs WHERE slug = $1 AND id != $2 AND ${NOT_DELETED_SQL} LIMIT 1`,
          [trimmedSlug, blog.id || id],
        );
        if (existingBlogs.length > 0) {
          return res.status(409).json({
            success: false,
            message: "A blog post with this slug already exists",
          });
        }
      }
      updateData.slug = trimmedSlug;
    }

    if (content !== undefined) {
      updateData.content = content == null ? "" : String(content);
    }
    if (excerpt !== undefined) updateData.excerpt = excerpt;
    if (category !== undefined) updateData.category = category;
    if (tags !== undefined) updateData.tags = tags;
    const resolvedFeaturedImage =
      featuredImage !== undefined ? featuredImage : featured_image;
    if (resolvedFeaturedImage !== undefined) {
      updateData.featured_image = resolvedFeaturedImage;
    }
    const resolvedAuthorName =
      authorName !== undefined ? authorName : author_name;
    if (resolvedAuthorName !== undefined) {
      updateData.author_name = resolvedAuthorName;
    }
    const resolvedFeatured =
      isFeatured !== undefined ? isFeatured : is_featured;
    if (resolvedFeatured !== undefined) {
      updateData.is_featured = Boolean(resolvedFeatured);
    }
    if (status !== undefined) {
      updateData.status = status;
      if (status === "published" && !(blog.published_at ?? blog.publishedAt)) {
        updateData.published_at = new Date().toISOString();
      }
    }

    const updated = await dbHelpers.updateById("blogs", id, updateData);

    res.json({
      success: true,
      data: updated,
      message: "Blog post updated successfully",
    });
  } catch (error) {
    // The unique index is authoritative when another writer reaches the slug
    // after the friendly preflight check has run.
    if (
      error?.code === "23505" &&
      ["blogs_slug_unique_active", "blogs_slug_key"].includes(error.constraint)
    ) {
      return res.status(409).json({
        success: false,
        message: "A blog post with this slug already exists",
      });
    }
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

// @route   DELETE /api/blogs/:id
// @desc    Delete a blog post (Admin)
// @access  Private/Admin
router.delete("/:id", protect, admin, async (req, res) => {
  try {
    const { id } = req.params;

    const blog = await dbHelpers.findById("blogs", id);
    if (!blog) {
      return res.status(404).json({
        success: false,
        message: "Blog post not found",
      });
    }

    await dbHelpers.softDelete("blogs", id, req.user.id);

    res.json({
      success: true,
      message: "Blog post moved to trash",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: sanitizeErrorMessage(error),
    });
  }
});

export default router;
